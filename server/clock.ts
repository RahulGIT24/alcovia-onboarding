// Simulated clock so reviewers can fast-forward time.
// now() = real time + an offset that is stored in the DB (so it survives restarts).
// EVERY piece of scheduling code uses now() instead of new Date().
import { pool } from './db.js';

let offsetMs = 0;

export function now(): Date {
  return new Date(Date.now() + offsetMs);
}

export async function loadClock() {
  const r = await pool.query(`SELECT value FROM settings WHERE key = 'clock_offset_ms'`);
  offsetMs = r.rows[0] ? Number(r.rows[0].value) : 0;
}

export async function setNow(target: Date) {
  offsetMs = target.getTime() - Date.now();
  await pool.query(
    `INSERT INTO settings (key, value) VALUES ('clock_offset_ms', $1)
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`,
    [JSON.stringify(offsetMs)],
  );
}
