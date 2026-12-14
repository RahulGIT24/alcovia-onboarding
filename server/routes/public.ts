// Public endpoints: the Razorpay webhook, plus the JSON API behind the parent's form,
// the APK download link and the (simulated) student app.
import express, { Router, Request, Response } from 'express';
import { createHmac, timingSafeEqual } from 'node:crypto';
import { pool, one, many } from '../db.js';
import { now } from '../clock.js';
import { kick } from '../jobs.js';
import { getSettings } from '../config.js';
import { localDate } from '../quietHours.js';
import { enroll, submitParentForm, recordAppLinkClick, appLogin, loadOnboarding, answerQuestion } from '../pipeline.js';
import { submitDailyLog } from '../engagement.js';
import { checkToken } from '../tokens.js';
import { allQuestions } from '../../shared/questions.js';

// ---------- Stage 1: Razorpay webhook ----------
// 1. Verify the HMAC signature over the RAW body (so we need express.raw, not express.json).
// 2. Enroll, keyed on the payment id. Razorpay retries webhooks; a retry is a no-op.
// 3. Answer fast. No external calls happen here: messages are queued as jobs.

export const webhooks = Router();

function validSignature(body: Buffer, signature: string | undefined) {
  if (!signature) return false;
  const expected = createHmac('sha256', process.env.RAZORPAY_WEBHOOK_SECRET ?? 'test_webhook_secret').update(body).digest('hex');
  return expected.length === signature.length && timingSafeEqual(Buffer.from(expected), Buffer.from(signature));
}

webhooks.post('/razorpay', express.raw({ type: 'application/json' }), async (req, res) => {
  if (!validSignature(req.body, req.get('x-razorpay-signature'))) return res.status(401).json({ error: 'bad signature' });
  const event = JSON.parse(req.body.toString('utf8'));
  if (event.event !== 'payment.captured') return res.json({ ignored: event.event });

  const p = event.payload.payment.entity;
  const r = await enroll({
    source: 'razorpay', externalId: p.id,
    name: p.notes?.student_name ?? 'Student', parentName: p.notes?.parent_name ?? 'Parent',
    parentPhone: p.contact, parentEmail: p.email, studentPhone: p.notes?.student_phone || undefined,
  });
  res.json({ ok: true, ...r });
});

// ---------- Public API: mounted at /api/public ----------

export const pub = Router();

// A bad link answers 404 (never existed) or 410 (expired / already used), with a reason the page can explain.
const linkProblem = (res: Response, reason: string) => res.status(reason === 'invalid' ? 404 : 410).json({ reason });

// ---------- Stage 2-4: the parent's onboarding form ----------

pub.get('/form/:token', async (req, res) => {
  const check = await checkToken(pool, req.params.token, 'parent_form');
  if (!check.ok) return linkProblem(res, check.reason);
  // Return only what this form needs, and only for the student the token belongs to.
  const s = await one(pool, `SELECT name, student_phone FROM students WHERE id = $1`, [check.studentId]);
  res.json({ studentName: s.name, studentPhone: s.student_phone ?? '' });
});

pub.post('/form/:token', async (req, res) => {
  const b = req.body;
  if (!b.school?.trim() || !b.city?.trim() || !b.studentName?.trim()) return res.status(400).json({ error: 'Please fill all required fields.' });
  const r = await submitParentForm(req.params.token, {
    studentName: b.studentName.trim(), studentPhone: b.studentPhone?.trim(), school: b.school.trim(), city: b.city.trim(),
  });
  if (!r.ok) return linkProblem(res, r.reason);
  await kick(); // send the app link right away (if inside the sending window)
  res.json({ ok: true });
});

// ---------- Stage 4: APK download link ----------
// POST, not GET: it records a click (a side effect), and link previewers only ever do GETs.

pub.post('/download/:token', async (req, res) => {
  const check = await recordAppLinkClick(req.params.token);
  if (!check.ok) return linkProblem(res, check.reason === 'used' ? 'expired' : check.reason);
  res.json({ ok: true });
});

// ---------- Simulated student app ----------
// Session = signed cookie "studentId.hmac" (httpOnly), so it can't be forged to see another student.

const SECRET = process.env.APP_SESSION_SECRET ?? 'dev_secret';
const sign = (id: number) => `${id}.${createHmac('sha256', SECRET).update(String(id)).digest('hex').slice(0, 32)}`;
function sessionStudent(req: Request): number | null {
  const v = req.cookies?.app_session as string | undefined;
  if (!v) return null;
  const id = Number(v.split('.')[0]);
  return v === sign(id) ? id : null;
}

/** What the app should show right now: login, the next question, or the home screen. */
pub.get('/app/me', async (req, res) => {
  const id = sessionStudent(req);
  if (!id) return res.json({ screen: 'login' });
  res.json(await appScreen(id));
});

pub.post('/app/login', async (req, res) => {
  const r = await appLogin(String(req.body.phone ?? ''));
  if ('error' in r) return res.status(400).json({ error: r.error });
  res.cookie('app_session', sign(r.studentId), { httpOnly: true, sameSite: 'lax' });
  res.json(await appScreen(r.studentId));
});

pub.post('/app/logout', (_req, res) => {
  res.clearCookie('app_session');
  res.json({ screen: 'login' });
});

pub.post('/app/answer', async (req, res) => {
  const id = sessionStudent(req);
  if (!id) return res.status(401).json({ error: 'Please log in again.' });
  const r = await answerQuestion(id, String(req.body.questionId), req.body.answer);
  if (r.error) return res.status(400).json({ error: r.error });
  res.json(await appScreen(id));
});

pub.post('/app/log', async (req, res) => {
  const id = sessionStudent(req);
  if (!id) return res.status(401).json({ error: 'Please log in again.' });
  await submitDailyLog(id, Math.max(1, Number(req.body.minutes) || 0), String(req.body.note ?? ''));
  res.json(await appScreen(id));
});

async function appScreen(studentId: number) {
  const { student, tree, answers, next } = await loadOnboarding(pool, studentId);
  const name = student.name as string;
  if (student.stage === 'IN_APP_ONBOARDING' && next) {
    // Only the ONE question the engine picked is sent to the app. The rest of the tree stays on the server.
    return { screen: 'question', name, question: next, answered: Object.keys(answers).length };
  }
  const s = await getSettings();
  const logs = await many(pool, `SELECT log_date::text, minutes, note FROM daily_logs WHERE student_id = $1 ORDER BY log_date DESC LIMIT 5`, [studentId]);
  const profile = allQuestions(tree)
    .filter((q) => q.type !== 'info' && q.id in answers)
    .map((q) => ({ question: q.text, answer: ([] as string[]).concat(answers[q.id]).map((v) => q.options?.find((o) => o.value === v)?.label ?? v).join(', ') }));
  return { screen: 'home', name, profile, logs, loggedToday: logs[0]?.log_date === localDate(now(), s.timezone) };
}
