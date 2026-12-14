// The onboarding pipeline: Stages 1-5.
//
// Stage machine (forward only):
//   PARENT_FORM_PENDING -> APP_INSTALL_PENDING -> IN_APP_ONBOARDING -> ACTIVE
//
// Rules that keep the admin panel truthful ("data correctness at the source"):
//   - The stage is changed in exactly one place: transition().
//   - transition() runs in the SAME transaction as the fact that caused it
//     (form row saved, first login recorded, last answer saved) and as scheduling the next step.
//     So the stage can never say "form done" without the form data being there, or vice versa.
import pg from 'pg';
import { tx, one, many, pool, Db } from './db.js';
import { now } from './clock.js';
import { scheduleJob, cancelJobs, registerHandler, Job } from './jobs.js';
import { getSettings, quietHoursOf } from './config.js';
import { nextAllowedTime } from './quietHours.js';
import { queueMessage } from './notify.js';
import { createToken, checkToken, linkFor } from './tokens.js';
import { Tree, Answers, nextQuestion, parseAnswer } from '../shared/questions.js';
import { ensureDailyCheck } from './engagement.js';

import { STAGES, Stage, STAGE_LABEL } from '../shared/stages.js';
export { STAGES, STAGE_LABEL };
export type { Stage };

/** Stages where we chase the family with reminders. */
const REMINDER_STAGES: Stage[] = ['PARENT_FORM_PENDING', 'APP_INSTALL_PENDING'];

export async function logEvent(db: Db, studentId: number, type: string, data: object = {}) {
  await db.query(`INSERT INTO events (student_id, type, data, created_at) VALUES ($1, $2, $3, $4)`, [
    studentId, type, JSON.stringify(data), now(),
  ]);
}

async function transition(c: pg.PoolClient, studentId: number, from: Stage, to: Stage) {
  // "WHERE stage = from" makes this a compare-and-set: if two requests race, only one wins.
  const r = await c.query(
    `UPDATE students SET stage = $3, stage_entered_at = $4, reminders_sent = 0, escalated = false, stalled = false
     WHERE id = $1 AND stage = $2`,
    [studentId, from, to, now()],
  );
  if (r.rowCount === 0) throw new Error(`Student ${studentId} is not in stage ${from}`);
  await cancelJobs(c, studentId, 'reminder'); // reminders for the old stage are no longer relevant
  await logEvent(c, studentId, 'stage_changed', { from, to });
}

function templateVars(s: any, extra: Record<string, unknown> = {}) {
  return {
    studentName: s.name, parentName: s.parent_name, parentPhone: s.parent_phone,
    stageLabel: STAGE_LABEL[s.stage as Stage], source: s.source, ...extra,
  };
}

// ---------------- Stage 1: trigger ----------------

export interface EnrollInput {
  source: 'razorpay' | 'admin_trial';
  externalId: string; // razorpay payment id, or the idempotency key of the admin form
  name: string;
  parentName: string;
  parentPhone: string;
  parentEmail: string;
  studentPhone?: string;
}

/**
 * The single entry point for both payment and trial. Idempotent:
 * the triggers table has UNIQUE(source, external_id). A duplicate webhook or a double click
 * hits the constraint, inserts nothing, and we return the student created the first time.
 * (Two truly simultaneous duplicates: the second INSERT waits for the first transaction and then
 * does nothing.)
 */
export async function enroll(input: EnrollInput): Promise<{ studentId: number; duplicate: boolean }> {
  return tx(async (c) => {
    const trigger = await one(
      c,
      `INSERT INTO triggers (source, external_id, created_at) VALUES ($1, $2, $3)
       ON CONFLICT (source, external_id) DO NOTHING RETURNING id`,
      [input.source, input.externalId, now()],
    );
    if (!trigger) {
      const existing = await one(c, `SELECT student_id FROM triggers WHERE source = $1 AND external_id = $2`, [
        input.source, input.externalId,
      ]);
      return { studentId: existing.student_id, duplicate: true };
    }

    // Assign the CRO with the fewest students still in onboarding (simple round-robin by load).
    const cro = await one(
      c,
      `SELECT c.id FROM cros c
       LEFT JOIN students s ON s.cro_id = c.id AND s.stage <> 'ACTIVE'
       GROUP BY c.id ORDER BY count(s.id), c.id LIMIT 1`,
    );

    const s = await one(
      c,
      `INSERT INTO students (name, student_phone, parent_name, parent_phone, parent_email, cro_id, source,
                             stage, stage_entered_at, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, 'PARENT_FORM_PENDING', $8, $8) RETURNING *`,
      [input.name, input.studentPhone || null, input.parentName, input.parentPhone, input.parentEmail,
       cro?.id ?? null, input.source === 'razorpay' ? 'payment' : 'trial', now()],
    );
    await c.query(`UPDATE triggers SET student_id = $1 WHERE id = $2`, [s.id, trigger.id]);
    await logEvent(c, s.id, 'enrolled', { source: input.source, externalId: input.externalId });

    // ---- Stage 2: parent onboarding link + tell the CRO ----
    await sendFormLink(c, s, 'initial', 'parent_form_link');
    await queueMessage(c, {
      studentId: s.id, audience: 'cro', template: 'cro_new_student',
      vars: templateVars(s), messageKey: `${s.id}:cro_new_student`,
    });
    await scheduleReminder(c, s.id, 'PARENT_FORM_PENDING', 1);
    return { studentId: s.id, duplicate: false };
  });
}

/** Every message gets its own fresh link (we only store hashes, so we can't re-send an old one). */
async function sendFormLink(c: Db, s: any, step: string, template: string, extra: Record<string, unknown> = {}, manual = false) {
  const settings = await getSettings(c);
  const token = await createToken(c, s.id, 'parent_form', settings.linkExpiryDays);
  await queueMessage(c, {
    studentId: s.id, audience: 'parent', template, manual,
    vars: templateVars(s, { link: linkFor('parent_form', token), ...extra }),
    messageKey: `${s.id}:PARENT_FORM_PENDING:${step}:parent`,
  });
}

async function sendAppLink(c: Db, s: any, step: string, template: string, extra: Record<string, unknown> = {}, manual = false) {
  const settings = await getSettings(c);
  const token = await createToken(c, s.id, 'app_download', settings.linkExpiryDays);
  const vars = templateVars(s, { link: linkFor('app_download', token), loginPhone: s.student_phone || s.parent_phone, ...extra });
  for (const audience of ['parent', 'student'] as const) {
    await queueMessage(c, {
      studentId: s.id, audience, template, vars, manual,
      messageKey: `${s.id}:APP_INSTALL_PENDING:${step}:${audience}`,
    });
  }
}

// ---------------- Stage 3 / 4: reminders ----------------

/**
 * Next reminder = (when the previous message actually goes out) + interval, pushed out of quiet hours.
 * Counting from the actual send time means a message held until 8 AM is never followed by a
 * reminder at 8 AM too.
 */
async function scheduleReminder(c: Db, studentId: number, stage: Stage, n: number) {
  const settings = await getSettings(c);
  const q = quietHoursOf(settings);
  const previousSendAt = nextAllowedTime(now(), q);
  const due = new Date(previousSendAt.getTime() + settings.reminderIntervalHours * 3600_000);
  const runAt = nextAllowedTime(due, q);
  await scheduleJob(c, {
    type: 'reminder', studentId, runAt,
    payload: { stage, n, deferredFrom: runAt > due ? due : undefined },
    dedupeKey: `reminder:${studentId}:${stage}:${n}`,
  });
}

/**
 * Reminder policy (all numbers configurable):
 *   reminders 1..maxReminders every `interval` hours -> family + FYI to the CRO
 *   at reminder #escalateAfter -> CRO gets "ACTION NEEDED: call the parent" (student flagged)
 *   one interval after the last reminder, still nothing -> stop messaging the family,
 *   mark "stalled", hand over to the CRO. More messages after that is spam, and a human call works better.
 *
 * Runs in one transaction, and the job is marked done in the same transaction, so a crash
 * can't send reminder #3 twice. A reminder for a stage the student has already left is ignored.
 */
async function reminderJob(job: Job) {
  await tx(async (c) => {
    await runReminder(c, job);
    await c.query(`UPDATE jobs SET status = 'done' WHERE id = $1`, [job.id]);
  });
}
registerHandler('reminder', reminderJob);

async function runReminder(c: pg.PoolClient, job: Job) {
  const { stage, n } = job.payload as { stage: Stage; n: number };
  const s = await one(c, `SELECT * FROM students WHERE id = $1 FOR UPDATE`, [job.student_id]);
  if (!s || s.stage !== stage || s.paused || s.stalled) return; // stale reminder: nothing to do
  const settings = await getSettings(c);
  const vars = { n, max: settings.maxReminders };

  if (n > settings.maxReminders) {
    await c.query(`UPDATE students SET stalled = true, escalated = true WHERE id = $1`, [s.id]);
    await logEvent(c, s.id, 'stalled', { remindersSent: settings.maxReminders });
    await queueMessage(c, {
      studentId: s.id, audience: 'cro', template: 'cro_stalled',
      vars: templateVars(s, { n: settings.maxReminders }), messageKey: `${s.id}:${stage}:stalled:cro`,
    });
    return;
  }

  if (stage === 'PARENT_FORM_PENDING') await sendFormLink(c, s, `reminder${n}`, 'parent_form_reminder', vars);
  else await sendAppLink(c, s, `reminder${n}`, 'app_reminder', vars);

  const escalate = n === settings.escalateAfter;
  const hours = Math.round((now().getTime() - new Date(s.stage_entered_at).getTime()) / 3600_000);
  await queueMessage(c, {
    studentId: s.id, audience: 'cro', template: escalate ? 'cro_escalation' : 'cro_reminder',
    vars: templateVars(s, { ...vars, hours }), messageKey: `${s.id}:${stage}:reminder${n}:cro`,
  });
  if (escalate) {
    await c.query(`UPDATE students SET escalated = true WHERE id = $1`, [s.id]);
    await logEvent(c, s.id, 'escalated_to_cro', { afterReminders: n });
  }

  await c.query(`UPDATE students SET reminders_sent = GREATEST(reminders_sent, $2) WHERE id = $1`, [s.id, n]);
  await logEvent(c, s.id, 'reminder_sent', { stage, n });
  await scheduleReminder(c, s.id, stage, n + 1);
}

// ---------------- Stage 4: parent submits the form ----------------

export interface FormData {
  studentName: string;
  studentPhone?: string;
  school: string;
  city: string;
}

export async function submitParentForm(token: string, data: FormData) {
  return tx(async (c) => {
    const check = await checkToken(c, token, 'parent_form', true);
    if (!check.ok) return { ok: false as const, reason: check.reason };

    const s = await one(c, `SELECT * FROM students WHERE id = $1 FOR UPDATE`, [check.studentId]);
    if (s.stage !== 'PARENT_FORM_PENDING') return { ok: false as const, reason: 'used' as const };

    // Kill every form link of this student: a form can be submitted once.
    await c.query(`UPDATE tokens SET used_at = $2 WHERE student_id = $1 AND purpose = 'parent_form' AND used_at IS NULL`, [
      s.id, now(),
    ]);
    const updated = await one(
      c,
      `UPDATE students SET form_data = $2, name = $3, student_phone = COALESCE(NULLIF($4, ''), student_phone)
       WHERE id = $1 RETURNING *`,
      [s.id, JSON.stringify(data), data.studentName || s.name, data.studentPhone ?? ''],
    );
    await logEvent(c, s.id, 'parent_form_submitted', {});
    await transition(c, s.id, 'PARENT_FORM_PENDING', 'APP_INSTALL_PENDING');

    await sendAppLink(c, { ...updated, stage: 'APP_INSTALL_PENDING' }, 'initial', 'app_link');
    await scheduleReminder(c, s.id, 'APP_INSTALL_PENDING', 1);
    return { ok: true as const, studentId: s.id };
  });
}

/** APK link clicked: a soft signal (they probably downloaded), logged for the CRO. Doesn't move the stage. */
export async function recordAppLinkClick(token: string) {
  const check = await checkToken(pool, token, 'app_download');
  if (check.ok) await logEvent(pool, check.studentId, 'app_link_clicked', {});
  return check;
}

// ---------------- Stage 4 -> 5: first login (the authoritative "installed" signal) ----------------

/** Called when the student logs into the app. Returns the student id, or null if no match. */
export async function appLogin(phone: string): Promise<{ studentId: number } | { error: string }> {
  const s = await one(
    pool,
    `SELECT * FROM students WHERE student_phone = $1 OR (student_phone IS NULL AND parent_phone = $1)
     ORDER BY id DESC LIMIT 1`,
    [phone.trim()],
  );
  if (!s) return { error: 'No student found with this phone number.' };
  if (s.stage === 'PARENT_FORM_PENDING') return { error: 'Your parent needs to complete the onboarding form first.' };

  if (s.stage === 'APP_INSTALL_PENDING') {
    await tx(async (c) => {
      const locked = await one(c, `SELECT stage FROM students WHERE id = $1 FOR UPDATE`, [s.id]);
      if (locked.stage !== 'APP_INSTALL_PENDING') return; // someone else (another device) got here first
      const tree = await one(c, `SELECT max(version) AS v FROM question_trees`);
      await c.query(`UPDATE students SET tree_version = $2 WHERE id = $1`, [s.id, tree.v]);
      await logEvent(c, s.id, 'first_login', {});
      await transition(c, s.id, 'APP_INSTALL_PENDING', 'IN_APP_ONBOARDING');
    });
  }
  return { studentId: s.id };
}

// ---------------- Stage 5: adaptive in-app onboarding ----------------

export async function loadOnboarding(db: Db, studentId: number) {
  const s = await one(db, `SELECT * FROM students WHERE id = $1`, [studentId]);
  const treeRow = await one(db, `SELECT tree FROM question_trees WHERE version = $1`, [s.tree_version]);
  const rows = await many(db, `SELECT question_id, answer FROM onboarding_answers WHERE student_id = $1 ORDER BY created_at`, [studentId]);
  const answers: Answers = Object.fromEntries(rows.map((r) => [r.question_id, r.answer]));
  const tree: Tree = treeRow?.tree ?? { questions: [] };
  return { student: s, tree, answers, next: nextQuestion(tree, answers) };
}

export async function answerQuestion(studentId: number, questionId: string, raw: unknown) {
  return tx(async (c) => {
    await c.query(`SELECT id FROM students WHERE id = $1 FOR UPDATE`, [studentId]);
    const { student, tree, answers, next } = await loadOnboarding(c, studentId);
    if (student.stage !== 'IN_APP_ONBOARDING') return { error: null }; // already done
    // Only the question the engine would show RIGHT NOW can be answered.
    // A stale tab or a forged request for a hidden question is rejected.
    if (!next || next.id !== questionId) return { error: null };

    const parsed = parseAnswer(next, raw);
    if (!parsed.ok) return { error: parsed.error };
    await c.query(
      `INSERT INTO onboarding_answers (student_id, question_id, answer, created_at) VALUES ($1, $2, $3, $4)
       ON CONFLICT DO NOTHING`,
      [studentId, questionId, JSON.stringify(parsed.value), now()],
    );

    if (!nextQuestion(tree, { ...answers, [questionId]: parsed.value })) {
      await logEvent(c, studentId, 'onboarding_completed', {});
      await transition(c, studentId, 'IN_APP_ONBOARDING', 'ACTIVE');
      await ensureDailyCheck(c);
    }
    return { error: null };
  });
}

// ---------------- Admin overrides ----------------

export async function pause(studentId: number) {
  await tx(async (c) => {
    await c.query(`UPDATE students SET paused = true WHERE id = $1`, [studentId]);
    await cancelJobs(c, studentId, 'reminder');
    await logEvent(c, studentId, 'automation_paused', {});
  });
}

/** Resume (or restart a stalled student): reminders start again from the next interval. */
export async function resume(studentId: number) {
  await tx(async (c) => {
    const s = await one(c, `SELECT * FROM students WHERE id = $1 FOR UPDATE`, [studentId]);
    const restart = s.stalled;
    const updated = await one(
      c,
      `UPDATE students SET paused = false, stalled = false,
         escalated = CASE WHEN $2 THEN false ELSE escalated END,
         reminders_sent = CASE WHEN $2 THEN 0 ELSE reminders_sent END
       WHERE id = $1 RETURNING *`,
      [studentId, restart],
    );
    await logEvent(c, studentId, restart ? 'automation_restarted' : 'automation_resumed', {});
    if (REMINDER_STAGES.includes(updated.stage)) {
      await cancelJobs(c, studentId, 'reminder');
      await scheduleReminder(c, studentId, updated.stage, updated.reminders_sent + 1);
    }
  });
}

/** Manual resend of the current step's link. `key` comes from the admin form so a double click sends once. */
export async function resendCurrentStep(studentId: number, key: string) {
  return tx(async (c) => {
    const s = await one(c, `SELECT * FROM students WHERE id = $1`, [studentId]);
    if (s.stage === 'PARENT_FORM_PENDING') await sendFormLink(c, s, `manual-${key}`, 'parent_form_link', {}, true);
    else if (s.stage === 'APP_INSTALL_PENDING') await sendAppLink(c, s, `manual-${key}`, 'app_link', {}, true);
    else return false;
    await logEvent(c, studentId, 'manual_resend', { stage: s.stage });
    return true;
  });
}

export async function updateContact(
  studentId: number,
  d: { parentPhone: string; parentEmail: string; studentPhone: string },
) {
  await tx(async (c) => {
    await c.query(
      `UPDATE students SET parent_phone = $2, parent_email = $3, student_phone = NULLIF($4, '') WHERE id = $1`,
      [studentId, d.parentPhone.trim(), d.parentEmail.trim(), d.studentPhone.trim()],
    );
    await logEvent(c, studentId, 'contact_updated', d);
  });
}
