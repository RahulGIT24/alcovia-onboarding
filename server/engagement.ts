// Stage 6: ongoing monitoring. A working example rule: the daily study log.
//
// Once a day at `dailyLogCheckHour` IST (default 7 PM, inside the sending window) we look at every
// ACTIVE student and count the days since their last log:
//   1 day  -> nudge the student
//   2+ days -> nudge the student and the parent
//   N days (inactivityEscalateDays) -> escalate to the CRO, with context (last log, onboarding profile)
// The job reschedules itself for the next day. It's a row in the jobs table, so it survives restarts,
// and its dedupe key is the date, so it can never run twice for the same day.
import pg from 'pg';
import { DateTime } from 'luxon';
import { tx, many, Db } from './db.js';
import { now } from './clock.js';
import { scheduleJob, registerHandler, Job } from './jobs.js';
import { getSettings } from './config.js';
import { localDate } from './quietHours.js';
import { queueMessage } from './notify.js';

/** Make sure the next daily check is scheduled (safe to call any number of times). */
export async function ensureDailyCheck(db: Db) {
  const s = await getSettings(db);
  const local = DateTime.fromJSDate(now(), { zone: s.timezone });
  let at = local.set({ hour: s.dailyLogCheckHour, minute: 0, second: 0, millisecond: 0 });
  if (at <= local) at = at.plus({ days: 1 });
  await scheduleJob(db, {
    type: 'daily_check',
    runAt: at.toJSDate(),
    payload: { date: at.toISODate() },
    dedupeKey: `daily_check:${at.toISODate()}`,
  });
}

async function dailyCheckJob(job: Job) {
  await tx(async (c) => {
    await runDailyCheck(c, job.payload.date);
    await c.query(`UPDATE jobs SET status = 'done' WHERE id = $1`, [job.id]);
    await ensureDailyCheck(c);
  });
}
registerHandler('daily_check', dailyCheckJob);

async function runDailyCheck(c: pg.PoolClient, today: string) {
  const s = await getSettings(c);
  const students = await many(
    c,
    `SELECT st.*, (SELECT max(log_date) FROM daily_logs d WHERE d.student_id = st.id)::text AS last_log
     FROM students st WHERE st.stage = 'ACTIVE' AND NOT st.paused`,
  );

  for (const st of students) {
    const activeSince = localDate(new Date(st.stage_entered_at), s.timezone);
    const from = st.last_log && st.last_log > activeSince ? st.last_log : activeSince;
    const daysMissed = Math.round(DateTime.fromISO(today).diff(DateTime.fromISO(from), 'days').days);
    if (st.last_log === today || daysMissed < 1) continue;

    const vars = { studentName: st.name, parentName: st.parent_name, parentPhone: st.parent_phone, days: daysMissed };
    const key = `${st.id}:daily:${today}`;

    await queueMessage(c, { studentId: st.id, audience: 'student', template: 'nudge_student_log', vars, messageKey: `${key}:student` });
    if (daysMissed >= 2) {
      await queueMessage(c, { studentId: st.id, audience: 'parent', template: 'nudge_parent_log', vars, messageKey: `${key}:parent` });
    }
    if (daysMissed === s.inactivityEscalateDays) {
      const answers = await many(c, `SELECT question_id, answer FROM onboarding_answers WHERE student_id = $1`, [st.id]);
      const profile = answers
        .filter((a) => a.answer !== 'seen')
        .map((a) => `${a.question_id}=${[].concat(a.answer).join('/')}`)
        .join(', ');
      await queueMessage(c, {
        studentId: st.id, audience: 'cro', template: 'cro_inactivity',
        vars: { ...vars, lastLog: st.last_log ?? 'never', profile }, messageKey: `${key}:cro`,
      });
      await c.query(`UPDATE students SET escalated = true WHERE id = $1`, [st.id]);
    }
    await c.query(`INSERT INTO events (student_id, type, data, created_at) VALUES ($1, 'daily_log_missed', $2, $3)`, [
      st.id, JSON.stringify({ daysMissed }), now(),
    ]);
  }
}

export async function submitDailyLog(studentId: number, minutes: number, note: string) {
  const s = await getSettings();
  await tx(async (c) => {
    await c.query(
      `INSERT INTO daily_logs (student_id, log_date, minutes, note, created_at) VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (student_id, log_date) DO UPDATE SET minutes = EXCLUDED.minutes, note = EXCLUDED.note`,
      [studentId, localDate(now(), s.timezone), minutes, note, now()],
    );
    // Logging again clears an inactivity escalation.
    await c.query(`UPDATE students SET escalated = false WHERE id = $1 AND stage = 'ACTIVE'`, [studentId]);
  });
}
