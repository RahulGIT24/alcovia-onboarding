// A tiny durable job queue on top of Postgres.
//
// - A job is a row with a run_at time. Nothing lives only in memory, so a restart loses nothing.
// - Workers claim due jobs with FOR UPDATE SKIP LOCKED, so two workers never run the same job.
// - A claimed job gets a lease (locked_until, in REAL time). If the worker dies mid-job,
//   the lease expires and the job is picked up again.
// - dedupe_key UNIQUE: scheduling the same step twice is a no-op.
import { Db, pool, one } from './db.js';
import { now, setNow, loadClock } from './clock.js';

export interface Job {
  id: number;
  type: string;
  student_id: number | null;
  payload: any;
  run_at: Date;
  attempts: number;
}

/** A handler may ask to run again later (e.g. a send that hit quiet hours or a temporary error). */
export type JobResult = void | { rescheduleAt: Date };
type Handler = (job: Job) => Promise<JobResult>;

const handlers: Record<string, Handler> = {};
export function registerHandler(type: string, fn: Handler) {
  handlers[type] = fn;
}

export async function scheduleJob(
  db: Db,
  j: { type: string; studentId?: number | null; payload?: object; runAt: Date; dedupeKey?: string },
) {
  await db.query(
    `INSERT INTO jobs (type, student_id, payload, run_at, dedupe_key, created_at)
     VALUES ($1, $2, $3, $4, $5, $6)
     ON CONFLICT (dedupe_key) DO NOTHING`,
    [j.type, j.studentId ?? null, JSON.stringify(j.payload ?? {}), j.runAt, j.dedupeKey ?? null, now()],
  );
}

/** Cancel pending jobs. Setting dedupe_key to NULL frees the key so the step can be scheduled again later. */
export async function cancelJobs(db: Db, studentId: number, type: string) {
  await db.query(
    `UPDATE jobs SET status = 'cancelled', dedupe_key = NULL
     WHERE student_id = $1 AND type = $2 AND status = 'pending'`,
    [studentId, type],
  );
}

const MAX_JOB_ATTEMPTS = 5;

async function claimDueJobs(limit = 20): Promise<Job[]> {
  const r = await pool.query(
    `UPDATE jobs SET status = 'running', locked_until = now() + interval '60 seconds'
     WHERE id IN (
       SELECT id FROM jobs
       WHERE (status = 'pending' AND run_at <= $1)
          OR (status = 'running' AND locked_until < now())   -- lease expired: worker crashed
       ORDER BY run_at
       LIMIT $2
       FOR UPDATE SKIP LOCKED
     )
     RETURNING *`,
    [now(), limit],
  );
  return r.rows;
}

async function runJob(job: Job) {
  const handler = handlers[job.type];
  try {
    if (!handler) throw new Error(`No handler for job type ${job.type}`);
    const result = await handler(job);
    if (result && 'rescheduleAt' in result) {
      await pool.query(
        `UPDATE jobs SET status = 'pending', run_at = $2, locked_until = NULL WHERE id = $1`,
        [job.id, result.rescheduleAt],
      );
    } else {
      await pool.query(`UPDATE jobs SET status = 'done', locked_until = NULL WHERE id = $1`, [job.id]);
    }
  } catch (e: any) {
    // Unexpected error (bug, DB hiccup): retry with backoff, then give up loudly (shows in "Needs attention").
    const attempts = job.attempts + 1;
    const failed = attempts >= MAX_JOB_ATTEMPTS;
    console.error(`[job ${job.id} ${job.type}] attempt ${attempts} failed:`, e.message);
    await pool.query(
      `UPDATE jobs SET status = $2, attempts = $3, last_error = $4, locked_until = NULL,
                       run_at = $5
       WHERE id = $1`,
      [job.id, failed ? 'failed' : 'pending', attempts, String(e.message),
       new Date(now().getTime() + attempts * 60_000)],
    );
  }
}

async function runDueJobsUnsafe() {
  for (let round = 0; round < 50; round++) {
    const jobs = await claimDueJobs();
    if (jobs.length === 0) return;
    for (const job of jobs) await runJob(job);
  }
}

// Within this process, only one "run jobs" pass at a time (the timer loop and the
// fast-forward button would otherwise race). Across processes, SKIP LOCKED does that job.
let chain: Promise<unknown> = Promise.resolve();
function exclusive<T>(fn: () => Promise<T>): Promise<T> {
  const p = chain.then(fn);
  chain = p.catch(() => {});
  return p;
}

/** Run everything that is due right now. Called after admin actions so the UI shows results immediately. */
export function kick() {
  return exclusive(runDueJobsUnsafe);
}

let timer: NodeJS.Timeout | undefined;
export function startWorker(intervalMs = 1000) {
  let busy = false;
  timer = setInterval(async () => {
    if (busy) return;
    busy = true;
    try {
      await exclusive(async () => {
        await loadClock();
        await runDueJobsUnsafe();
      });
    } catch (e) {
      console.error('worker tick failed', e);
    } finally {
      busy = false;
    }
  }, intervalMs);
}
export function stopWorker() {
  clearInterval(timer);
}

// ---------- Time travel (demo only) ----------
// We don't just jump the clock: we step through every job due on the way,
// setting the clock to each job's run_at, so things happen in the same order and at
// the same simulated times as they would in real life.

export function advanceTime(ms: number) {
  return exclusive(async () => {
    const target = now().getTime() + ms;
    for (let i = 0; i < 2000; i++) {
      const next = await one(pool, `SELECT min(run_at) AS t FROM jobs WHERE status = 'pending'`);
      if (!next?.t || new Date(next.t).getTime() > target) break;
      if (new Date(next.t) > now()) await setNow(new Date(next.t));
      await runDueJobsUnsafe();
    }
    await setNow(new Date(target));
    await runDueJobsUnsafe();
  });
}

/** Jump straight to the next scheduled job (whatever it is) and run it. */
export function jumpToNextJob() {
  return exclusive(async () => {
    const next = await one(pool, `SELECT min(run_at) AS t FROM jobs WHERE status = 'pending'`);
    if (!next?.t) return false;
    // +1s so jobs due within the same second (e.g. two students' reminders) all run together.
    const target = new Date(new Date(next.t).getTime() + 1000);
    if (target > now()) await setNow(target);
    await runDueJobsUnsafe();
    return true;
  });
}
