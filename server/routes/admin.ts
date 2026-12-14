// Admin API (JSON), used by the React admin panel. Mounted at /api/admin.
// Convention: reads are GET, actions are POST. Success = 200 + JSON (often { message }).
// A problem the admin can fix = 400 + { error }. The React app shows both as a banner.
import { Router, Response } from 'express';
import { IANAZone } from 'luxon';
import { randomUUID, createHmac } from 'node:crypto';
import { pool, one, many } from '../db.js';
import { now, loadClock } from '../clock.js';
import { getSettings, saveSettings, getTemplates, saveTemplate, quietHoursOf, Settings, DEFAULT_TEMPLATES, Channel } from '../config.js';
import { isAllowed } from '../quietHours.js';
import { advanceTime, jumpToNextJob, kick } from '../jobs.js';
import { enroll, pause, resume, resendCurrentStep, updateContact, STAGES } from '../pipeline.js';
import { ensureDailyCheck } from '../engagement.js';
import { validateTree, allQuestions, findSiblings, makeId, makeOptionValue, Tree, Question } from '../../shared/questions.js';

export const admin = Router();

const fail = (res: Response, error: string, status = 400) => res.status(status).json({ error });

// ---------- Needs attention (also gives the red count in the nav) ----------

async function attentionData() {
  const s = await getSettings();
  const stuckBefore = new Date(now().getTime() - s.stuckAfterHours * 3600_000);
  const [failed, escalated, stuck, failedJobs, paused] = await Promise.all([
    many(pool, `SELECT n.*, st.name AS student_name,
                  EXISTS (SELECT 1 FROM notifications o WHERE o.message_key = n.message_key AND o.status = 'delivered') AS reached_other
                FROM notifications n JOIN students st ON st.id = n.student_id
                WHERE n.status = 'failed' AND n.resolved_at IS NULL ORDER BY n.created_at DESC`),
    many(pool, `SELECT s.*, (SELECT type FROM events e WHERE e.student_id = s.id
                  AND type IN ('unreachable', 'escalated_to_cro', 'stalled', 'daily_log_missed') ORDER BY id DESC LIMIT 1) AS reason
                FROM students s WHERE escalated OR stalled ORDER BY stage_entered_at`),
    many(pool, `SELECT * FROM students WHERE stage <> 'ACTIVE' AND NOT paused AND NOT escalated AND stage_entered_at < $1
                ORDER BY stage_entered_at`, [stuckBefore]),
    many(pool, `SELECT * FROM jobs WHERE status = 'failed' ORDER BY id DESC`),
    many(pool, `SELECT * FROM students WHERE paused ORDER BY id`),
  ]);
  return { failed, escalated, stuck, failedJobs, paused, stuckAfterHours: s.stuckAfterHours };
}

admin.get('/attention', async (_req, res) => {
  res.json(await attentionData());
});

// ---------- Header: simulated clock + attention count ----------

admin.get('/status', async (_req, res) => {
  const s = await getSettings();
  const a = await attentionData();
  res.json({
    now: now(),
    aheadMs: now().getTime() - Date.now(),
    timezone: s.timezone,
    quietStart: s.quietStart,
    sendingAllowed: isAllowed(now(), quietHoursOf(s)),
    attentionCount: a.failed.length + a.escalated.length + a.stuck.length + a.failedJobs.length,
  });
});

admin.post('/time', async (req, res) => {
  if (req.body.advance === 'next') {
    const ran = await jumpToNextJob();
    return ran ? res.json({ message: 'Jumped to the next scheduled event and ran it.' }) : fail(res, 'Nothing is scheduled.');
  }
  const steps: Record<string, number> = { '1h': 3600_000, '4h': 4 * 3600_000, '1d': 24 * 3600_000 };
  const ms = steps[req.body.advance];
  if (!ms) return fail(res, 'Unknown step');
  await advanceTime(ms);
  res.json({ message: `Moved the clock forward ${req.body.advance}.` });
});

// ---------- Pipeline ----------

admin.get('/pipeline', async (req, res) => {
  const stage = STAGES.includes(req.query.stage as any) ? (req.query.stage as string) : null;
  const counts = Object.fromEntries(
    (await many(pool, `SELECT stage, count(*)::int AS n FROM students GROUP BY stage`)).map((r) => [r.stage, r.n]),
  );
  const students = await many(
    pool,
    `SELECT s.*, c.name AS cro_name,
       (SELECT row_to_json(j) FROM (SELECT type, run_at, payload FROM jobs
          WHERE student_id = s.id AND status = 'pending' AND type = 'reminder' ORDER BY run_at LIMIT 1) j) AS next_job
     FROM students s LEFT JOIN cros c ON c.id = s.cro_id
     WHERE ($1::text IS NULL OR s.stage = $1)
     ORDER BY s.id DESC`,
    [stage],
  );
  const s = await getSettings();
  res.json({ counts, students, now: now(), maxReminders: s.maxReminders, stuckAfterHours: s.stuckAfterHours });
});

// ---------- Student detail + actions ----------

admin.get('/students/:id', async (req, res) => {
  const id = Number(req.params.id);
  const student = await one(pool, `SELECT s.*, c.name AS cro_name FROM students s LEFT JOIN cros c ON c.id = s.cro_id WHERE s.id = $1`, [id]);
  if (!student) return fail(res, 'Student not found', 404);
  const [notifications, events, jobs, answerRows, logs, treeRow] = await Promise.all([
    many(pool, `SELECT * FROM notifications WHERE student_id = $1 ORDER BY id DESC`, [id]),
    many(pool, `SELECT * FROM events WHERE student_id = $1 ORDER BY id DESC`, [id]),
    many(pool, `SELECT j.*, n.channel AS n_channel, n.audience AS n_audience, n.template AS n_template
                FROM jobs j LEFT JOIN notifications n ON n.id = (j.payload->>'notificationId')::int
                WHERE j.student_id = $1 AND j.status = 'pending' ORDER BY j.run_at`, [id]),
    many(pool, `SELECT * FROM onboarding_answers WHERE student_id = $1 ORDER BY created_at`, [id]),
    many(pool, `SELECT log_date::text, minutes, note FROM daily_logs WHERE student_id = $1 ORDER BY log_date DESC LIMIT 7`, [id]),
    one(pool, `SELECT tree FROM question_trees WHERE version = $1`, [student.tree_version]),
  ]);
  // Turn stored answer keys ("jee") into what the admin wants to read ("JEE"), using the student's tree version.
  const questions = treeRow ? allQuestions(treeRow.tree) : [];
  const answers = answerRows
    .map((a) => ({ q: questions.find((q) => q.id === a.question_id), a }))
    .filter(({ q }) => q?.type !== 'info')
    .map(({ q, a }) => ({
      question: q?.text ?? a.question_id,
      answer: ([] as string[]).concat(a.answer).map((v) => q?.options?.find((o) => o.value === v)?.label ?? v).join(', '),
    }));
  res.json({ student, notifications, events, jobs, answers, logs, now: now() });
});

admin.post('/students/:id/pause', async (req, res) => {
  await pause(Number(req.params.id));
  res.json({ message: 'Automation paused. No reminders will be sent.' });
});

admin.post('/students/:id/resume', async (req, res) => {
  await resume(Number(req.params.id));
  await kick();
  res.json({ message: 'Automation resumed. Next reminder scheduled.' });
});

admin.post('/students/:id/resend', async (req, res) => {
  // `key` is created by the browser once per page view, so a double click resends only once.
  const sent = await resendCurrentStep(Number(req.params.id), String(req.body.key));
  if (!sent) return fail(res, 'Nothing to resend in this stage.');
  await kick();
  const s = await getSettings();
  res.json({ message: isAllowed(now(), quietHoursOf(s)) ? 'Fresh link sent.' : `Fresh link queued: it goes out at ${s.quietStart}:00 AM (quiet hours).` });
});

admin.post('/students/:id/contact', async (req, res) => {
  await updateContact(Number(req.params.id), req.body);
  res.json({ message: 'Contact details updated.' });
});

admin.post('/notifications/:id/resolve', async (req, res) => {
  await pool.query(`UPDATE notifications SET resolved_at = $2 WHERE id = $1`, [req.params.id, now()]);
  res.json({ message: 'Marked as resolved.' });
});

// ---------- Outbox / scheduler ----------

admin.get('/outbox', async (req, res) => {
  const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
  const rows = await many(
    pool,
    `SELECT * FROM mock_provider_messages
     WHERE $1 = '' OR to_address ILIKE '%' || $1 || '%' OR body ILIKE '%' || $1 || '%'
     ORDER BY id DESC LIMIT 300`,
    [q],
  );
  res.json({ messages: rows });
});

admin.get('/jobs', async (_req, res) => {
  const select = `SELECT j.*, s.name AS student_name, n.channel AS n_channel, n.audience AS n_audience, n.template AS n_template
                  FROM jobs j LEFT JOIN students s ON s.id = j.student_id
                  LEFT JOIN notifications n ON n.id = (j.payload->>'notificationId')::int`;
  const pending = await many(pool, `${select} WHERE j.status = 'pending' ORDER BY j.run_at LIMIT 200`);
  const recent = await many(pool, `${select} WHERE j.status IN ('done', 'failed') ORDER BY j.run_at DESC, j.id DESC LIMIT 50`);
  res.json({ pending, recent });
});

// ---------- Add student: trial + simulated payment ----------

admin.post('/trial', async (req, res) => {
  const b = req.body;
  if (!b.name?.trim() || !b.parentName?.trim() || !b.parentPhone?.trim() || !b.parentEmail?.trim()) return fail(res, 'Please fill all required fields.');
  const r = await enroll({
    source: 'admin_trial', externalId: String(b.idempotencyKey), name: b.name.trim(), parentName: b.parentName.trim(),
    parentPhone: b.parentPhone.trim(), parentEmail: b.parentEmail.trim(), studentPhone: b.studentPhone?.trim() || undefined,
  });
  await kick();
  res.json({ ...r, message: r.duplicate ? 'This trial was already granted (duplicate click ignored).' : 'Trial granted. Onboarding started.' });
});

/** Calls our own webhook endpoint over HTTP with a valid signature, exactly like Razorpay would. */
async function postWebhook(body: string) {
  const secret = process.env.RAZORPAY_WEBHOOK_SECRET ?? 'test_webhook_secret';
  const signature = createHmac('sha256', secret).update(body).digest('hex');
  const r = await fetch(`http://127.0.0.1:${process.env.PORT ?? 3000}/webhooks/razorpay`, {
    method: 'POST', headers: { 'content-type': 'application/json', 'x-razorpay-signature': signature }, body,
  });
  await kick();
  return { status: r.status, response: await r.json().catch(() => null), body };
}

admin.post('/simulate-payment', async (req, res) => {
  const b = req.body;
  if (!b.name?.trim() || !b.parentName?.trim() || !b.parentPhone?.trim() || !b.parentEmail?.trim()) return fail(res, 'Please fill all required fields.');
  const payload = {
    entity: 'event', event: 'payment.captured', created_at: Math.floor(now().getTime() / 1000),
    payload: { payment: { entity: {
      id: `pay_${randomUUID().replace(/-/g, '').slice(0, 14)}`, amount: 4999900, currency: 'INR', status: 'captured',
      email: b.parentEmail.trim(), contact: b.parentPhone.trim(),
      notes: { student_name: b.name.trim(), parent_name: b.parentName.trim(), student_phone: b.studentPhone?.trim() ?? '' },
    } } },
  };
  res.json(await postWebhook(JSON.stringify(payload)));
});

admin.post('/replay-webhook', async (req, res) => {
  res.json(await postWebhook(String(req.body.body)));
});

// ---------- Settings & templates ----------

admin.get('/settings', async (_req, res) => {
  res.json({ settings: await getSettings(), templates: await getTemplates() });
});

admin.post('/settings', async (req, res) => {
  const b = req.body;
  const current = await getSettings();
  const n = (k: keyof Settings) => Number(b[k]);
  const channels = (aud: 'parent' | 'student' | 'cro') =>
    ((b.channels?.[aud] ?? []) as string[]).filter((c) => ['whatsapp', 'sms', 'email'].includes(c)) as Channel[];
  const next: Settings = {
    ...current,
    reminderIntervalHours: n('reminderIntervalHours'), maxReminders: n('maxReminders'), escalateAfter: n('escalateAfter'),
    quietStart: n('quietStart'), quietEnd: n('quietEnd'), timezone: String(b.timezone ?? '').trim(),
    linkExpiryDays: n('linkExpiryDays'), maxSendAttempts: n('maxSendAttempts'), retryBackoffMinutes: n('retryBackoffMinutes'),
    stuckAfterHours: n('stuckAfterHours'), dailyLogCheckHour: n('dailyLogCheckHour'), inactivityEscalateDays: n('inactivityEscalateDays'),
    channels: { parent: channels('parent'), student: channels('student'), cro: channels('cro') },
    fallback: Object.fromEntries(Object.entries(b.fallback ?? {}).filter(([, v]) => v)) as Settings['fallback'],
  };
  const errors: string[] = [];
  if (!(next.quietStart >= 0 && next.quietEnd <= 24 && next.quietStart < next.quietEnd)) errors.push('Quiet hours: "from" must be before "stops at" (same day).');
  if (!(next.reminderIntervalHours >= 1)) errors.push('Interval must be at least 1 hour.');
  if (!(next.escalateAfter >= 1 && next.escalateAfter <= next.maxReminders)) errors.push('Escalation must happen at or before the last reminder.');
  if (!(next.maxSendAttempts >= 1)) errors.push('At least 1 send attempt.');
  if (!(next.dailyLogCheckHour >= next.quietStart && next.dailyLogCheckHour < next.quietEnd)) errors.push('Daily log check must be inside the sending window.');
  if (!IANAZone.isValidZone(next.timezone)) errors.push(`Unknown timezone "${next.timezone}".`);
  if (!next.channels.parent.length || !next.channels.cro.length) errors.push('Parent and CRO need at least one channel.');
  if (errors.length) return fail(res, errors.join(' '));
  await saveSettings(next);
  await ensureDailyCheck(pool);
  res.json({ message: 'Settings saved. They apply to everything scheduled from now on.' });
});

admin.post('/templates/:key', async (req, res) => {
  if (!(req.params.key in DEFAULT_TEMPLATES)) return fail(res, 'Unknown template');
  await saveTemplate(req.params.key, String(req.body.subject ?? ''), String(req.body.body ?? ''));
  res.json({ message: `Template "${req.params.key}" saved.` });
});

admin.post('/reset', async (_req, res) => {
  await pool.query(`TRUNCATE students, triggers, events, tokens, jobs, notifications, mock_provider_messages,
                    onboarding_answers, daily_logs RESTART IDENTITY CASCADE`);
  await pool.query(`DELETE FROM settings WHERE key = 'clock_offset_ms'`);
  await loadClock();
  await ensureDailyCheck(pool);
  res.json({ message: 'Demo data reset.' });
});

// ---------- Question tree ----------
// Admins edit a DRAFT (stored in settings). "Publish" validates the whole tree and saves it as a new
// version in question_trees. Students only ever see published versions, and keep the one they started on.

async function publishedTree() {
  const row = await one(pool, `SELECT * FROM question_trees ORDER BY version DESC LIMIT 1`);
  return { tree: (row?.tree ?? { questions: [] }) as Tree, version: (row?.version ?? null) as number | null, savedAt: row?.created_at ?? null };
}

async function draftTree(): Promise<Tree> {
  const d = await one(pool, `SELECT value FROM settings WHERE key = 'question_tree_draft'`);
  return d?.value ?? (await publishedTree()).tree;
}

async function saveDraft(tree: Tree) {
  await pool.query(
    `INSERT INTO settings (key, value) VALUES ('question_tree_draft', $1)
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`,
    [JSON.stringify(tree)],
  );
}

admin.get('/questions', async (_req, res) => {
  const published = await publishedTree();
  const draft = await draftTree();
  const usage = await one(pool, `SELECT count(*)::int AS n FROM students WHERE stage = 'IN_APP_ONBOARDING'`);
  res.json({
    draft, version: published.version, savedAt: published.savedAt, usage: usage.n,
    hasChanges: JSON.stringify(draft) !== JSON.stringify(published.tree),
    errors: validateTree(draft),
  });
});

/**
 * Add a new node, or edit an existing one, in the draft.
 * body: { mode: 'edit', target: questionId } or { mode: 'add', target: 'root' | 'parentId:optionValue' }
 *       + { text, type, options: [{ label, value }] }
 */
admin.post('/questions/save', async (req, res) => {
  const b = req.body;
  const tree = await draftTree();
  const text = String(b.text ?? '').trim();
  const type: Question['type'] = ['single', 'multi', 'info'].includes(b.type) ? b.type : 'single';
  const existing = b.mode === 'edit' ? allQuestions(tree).find((q) => q.id === b.target) : undefined;
  if (b.mode === 'edit' && !existing) return fail(res, 'That question no longer exists.');

  // Build the answer list. Existing answers keep their key and their branch (children).
  const rows = ((b.options ?? []) as any[]).map((o) => ({ label: String(o.label ?? '').trim(), value: String(o.value ?? '').trim() }));
  const options = type === 'info' ? [] : rows.filter((o) => o.label).map((o) => {
    const value = o.value || makeOptionValue(o.label);
    const old = existing?.options?.find((x) => x.value === value);
    return old?.children?.length ? { value, label: o.label, children: old.children } : { value, label: o.label };
  });

  // Never silently drop a branch: removing an answer that has follow-ups must be explicit.
  const lost = (existing?.options ?? []).filter((o) => o.children?.length && !options.some((n) => n.value === o.value));
  const errors: string[] = [];
  if (!text) errors.push('Text is required.');
  if (type !== 'info' && options.length < 2) errors.push('Add at least 2 answers.');
  if (new Set(options.map((o) => o.value)).size !== options.length) errors.push('Two answers are the same.');
  if (lost.length) errors.push(`"${lost.map((o) => o.label).join('", "')}" has follow-up questions. Delete those first.`);
  if (errors.length) return fail(res, errors.join(' '));

  let id: string;
  if (existing) {
    Object.assign(existing, { text, type, options: type === 'info' ? undefined : options });
    id = existing.id;
  } else {
    id = makeId(tree, text);
    const node: Question = { id, text, type, ...(type === 'info' ? {} : { options }) };
    if (b.target === 'root') {
      tree.questions.push(node);
    } else {
      const [parentId, value] = String(b.target).split(':');
      const option = allQuestions(tree).find((q) => q.id === parentId)?.options?.find((o) => o.value === value);
      if (!option) return fail(res, 'That branch no longer exists.');
      option.children = [...(option.children ?? []), node];
    }
  }
  await saveDraft(tree);
  res.json({ id, message: 'Saved to draft. Publish when ready.' });
});

admin.post('/questions/:id/move', async (req, res) => {
  const tree = await draftTree();
  const at = findSiblings(tree, req.params.id);
  if (!at) return fail(res, 'That question no longer exists.');
  const to = at.index + (req.body.dir === 'up' ? -1 : 1);
  if (to >= 0 && to < at.list.length) [at.list[at.index], at.list[to]] = [at.list[to], at.list[at.index]];
  await saveDraft(tree);
  res.json({});
});

admin.post('/questions/:id/delete', async (req, res) => {
  const tree = await draftTree();
  const at = findSiblings(tree, req.params.id);
  if (!at) return fail(res, 'That question no longer exists.');
  at.list.splice(at.index, 1); // removes the node together with its whole subtree
  await saveDraft(tree);
  res.json({ message: 'Deleted from the draft (with everything below it).' });
});

admin.post('/questions/publish', async (_req, res) => {
  const draft = await draftTree();
  if (validateTree(draft).length) return fail(res, 'Not published: fix the problems listed first.');
  await pool.query(`INSERT INTO question_trees (tree, created_at) VALUES ($1, $2)`, [JSON.stringify(draft), now()]);
  await pool.query(`DELETE FROM settings WHERE key = 'question_tree_draft'`);
  res.json({ message: 'Published. New students get this version on first login.' });
});

admin.post('/questions/discard', async (_req, res) => {
  await pool.query(`DELETE FROM settings WHERE key = 'question_tree_draft'`);
  res.json({ message: 'Draft discarded.' });
});
