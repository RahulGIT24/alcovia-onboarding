// Notifications: how a message goes from "we want to tell the parent X" to "delivered or loudly failed".
//
// 1. queueMessage() runs INSIDE the caller's transaction. It writes one notification row per
//    channel + a 'send' job. If the transaction rolls back, nothing is queued; if it commits,
//    the send is guaranteed to be attempted (transactional outbox).
// 2. The 'send' job calls the provider, outside any transaction.
//    - temporary error -> retry with backoff (up to maxSendAttempts)
//    - permanent error / retries used up -> mark failed, try the fallback channel
//    - every failure stays visible in the admin "Needs attention" page until resolved.
import { Db, pool, one, many } from './db.js';
import { now } from './clock.js';
import { scheduleJob, registerHandler, Job, JobResult } from './jobs.js';
import { getSettings, getTemplates, quietHoursOf, render, Audience, Channel } from './config.js';
import { nextAllowedTime, isAllowed } from './quietHours.js';
import { providerSend } from './providers.js';

interface Contacts {
  parent: { phone: string; email: string };
  student: { phone: string | null };
  cro: { phone: string; email: string } | null;
}

async function loadContacts(db: Db, studentId: number): Promise<Contacts> {
  const s = await one(
    db,
    `SELECT s.*, c.phone AS cro_phone, c.email AS cro_email
     FROM students s LEFT JOIN cros c ON c.id = s.cro_id WHERE s.id = $1`,
    [studentId],
  );
  return {
    parent: { phone: s.parent_phone, email: s.parent_email },
    student: { phone: s.student_phone },
    cro: s.cro_id ? { phone: s.cro_phone, email: s.cro_email } : null,
  };
}

function addressFor(contacts: Contacts, audience: Audience, channel: Channel): string | null {
  const who: any = contacts[audience];
  if (!who) return null;
  return channel === 'email' ? who.email ?? null : who.phone ?? null;
}

/**
 * Queue a message to one audience of a student.
 * messageKey must be deterministic for the step (e.g. "12:PARENT_FORM_PENDING:reminder3:parent"):
 * calling this twice with the same key never creates a second message.
 */
export async function queueMessage(
  db: Db,
  m: {
    studentId: number;
    audience: Audience;
    template: string;
    vars: Record<string, unknown>;
    messageKey: string;
    manual?: boolean;
  },
) {
  const settings = await getSettings(db);
  const templates = await getTemplates(db);
  const tpl = templates[m.template];
  if (!tpl) throw new Error(`Unknown template ${m.template}`);
  const contacts = await loadContacts(db, m.studentId);
  const subject = render(tpl.subject, m.vars);
  const body = render(tpl.body, m.vars);

  for (const channel of settings.channels[m.audience]) {
    const to = addressFor(contacts, m.audience, channel);
    if (!to) continue; // e.g. no student phone given: nothing to send on this channel
    await insertAndSchedule(db, { ...m, channel, to, subject, body, fallbackOf: null });
  }
}

async function insertAndSchedule(
  db: Db,
  n: {
    studentId: number; audience: Audience; template: string; messageKey: string; manual?: boolean;
    channel: Channel; to: string; subject: string; body: string; fallbackOf: number | null;
  },
) {
  const settings = await getSettings(db);
  const row = await one(
    db,
    `INSERT INTO notifications
       (student_id, message_key, idem_key, audience, channel, to_address, template, subject, body,
        fallback_of, manual, created_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
     ON CONFLICT (idem_key) DO NOTHING
     RETURNING id`,
    [n.studentId, n.messageKey, `${n.messageKey}:${n.channel}`, n.audience, n.channel, n.to,
     n.template, n.subject, n.body, n.fallbackOf, n.manual ?? false, now()],
  );
  if (!row) return; // already queued before -> idempotent no-op

  const due = now();
  const runAt = nextAllowedTime(due, quietHoursOf(settings));
  await scheduleJob(db, {
    type: 'send',
    studentId: n.studentId,
    payload: { notificationId: row.id, deferredFrom: runAt > due ? due : undefined },
    runAt,
    dedupeKey: `send:${row.id}`,
  });
}

// ---------- The 'send' job ----------

async function sendJob(job: Job): Promise<JobResult> {
  const n = await one(pool, `SELECT * FROM notifications WHERE id = $1`, [job.payload.notificationId]);
  if (!n || n.status === 'delivered' || n.status === 'failed') return; // already finished: idempotent

  const settings = await getSettings();
  const q = quietHoursOf(settings);
  // Check quiet hours again at send time: a retry or a slow queue could have drifted into the night.
  if (!isAllowed(now(), q)) return { rescheduleAt: nextAllowedTime(now(), q) };

  const attempt = n.attempts + 1;
  await pool.query(`UPDATE notifications SET status = 'sending', attempts = $2 WHERE id = $1`, [n.id, attempt]);

  const result = await providerSend({
    idempotencyKey: n.idem_key, channel: n.channel, to: n.to_address,
    subject: n.subject, body: n.body, attempt,
  });

  if (result.ok) {
    await pool.query(
      `UPDATE notifications SET status = 'delivered', provider_msg_id = $2, sent_at = $3, error = NULL WHERE id = $1`,
      [n.id, result.providerMessageId, now()],
    );
    return;
  }

  if (result.temporary && attempt < settings.maxSendAttempts) {
    await pool.query(`UPDATE notifications SET status = 'retrying', error = $2 WHERE id = $1`, [n.id, result.error]);
    const retryAt = new Date(now().getTime() + attempt * settings.retryBackoffMinutes * 60_000);
    return { rescheduleAt: nextAllowedTime(retryAt, q) };
  }

  await pool.query(`UPDATE notifications SET status = 'failed', error = $2 WHERE id = $1`, [n.id, result.error]);
  await tryFallback(n);
}

/** Failed on one channel -> try the configured fallback channel, unless this message already used it. */
async function tryFallback(n: any) {
  const settings = await getSettings();
  const usedChannels = (await many(pool, `SELECT channel FROM notifications WHERE message_key = $1`, [n.message_key]))
    .map((r) => r.channel);

  let next = settings.fallback[n.channel as Channel];
  const contacts = await loadContacts(pool, n.student_id);
  // Walk the fallback chain until we find a channel we haven't used and have an address for.
  const seen = new Set<string>();
  while (next && !seen.has(next)) {
    seen.add(next);
    const to = addressFor(contacts, n.audience, next);
    if (!usedChannels.includes(next) && to) {
      await insertAndSchedule(pool, {
        studentId: n.student_id, audience: n.audience, template: n.template, messageKey: n.message_key,
        manual: n.manual, channel: next, to, subject: n.subject, body: n.body, fallbackOf: n.id,
      });
      return;
    }
    next = settings.fallback[next];
  }
  // No fallback left. The failed rows show up in "Needs attention".
  // If the family was not reached on ANY channel, don't wait for 3 reminders: flag for the CRO now.
  const pending = await one(
    pool,
    `SELECT count(*) FILTER (WHERE status = 'delivered')::int AS delivered,
            count(*) FILTER (WHERE status NOT IN ('delivered', 'failed'))::int AS in_flight
     FROM notifications WHERE message_key = $1`,
    [n.message_key],
  );
  if (n.audience !== 'cro' && pending.delivered === 0 && pending.in_flight === 0) {
    const r = await pool.query(`UPDATE students SET escalated = true WHERE id = $1 AND NOT escalated`, [n.student_id]);
    if (r.rowCount) {
      await pool.query(`INSERT INTO events (student_id, type, data, created_at) VALUES ($1, 'unreachable', $2, $3)`, [
        n.student_id, JSON.stringify({ audience: n.audience, template: n.template }), now(),
      ]);
    }
  }
}

registerHandler('send', sendJob);
