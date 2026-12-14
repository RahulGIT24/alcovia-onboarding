// Quiet hours: messages only go out inside [start, end) in the configured timezone (IST).
// The server's own timezone never matters: we always convert explicitly with Luxon.
import { DateTime } from 'luxon';

export interface QuietHours {
  start: number; // hour sending is allowed from, e.g. 8  (08:00)
  end: number;   // hour sending stops,          e.g. 20 (20:00)
  timezone: string; // e.g. 'Asia/Kolkata'
}

/** Returns `t` if it is inside the sending window, otherwise the next moment the window opens. */
export function nextAllowedTime(t: Date, q: QuietHours): Date {
  const local = DateTime.fromJSDate(t, { zone: q.timezone });
  const windowStart = local.set({ hour: q.start, minute: 0, second: 0, millisecond: 0 });
  const windowEnd = local.set({ hour: q.end, minute: 0, second: 0, millisecond: 0 });

  if (local < windowStart) return windowStart.toJSDate();            // early morning -> today 8 AM
  if (local >= windowEnd) return windowStart.plus({ days: 1 }).toJSDate(); // evening/night -> tomorrow 8 AM
  return t;                                                          // inside the window -> now
}

export function isAllowed(t: Date, q: QuietHours): boolean {
  return nextAllowedTime(t, q).getTime() === t.getTime();
}

/** Human readable IST time, e.g. "13 Dec, 10:00 PM" */
export function fmt(t: Date | string | null | undefined, timezone = 'Asia/Kolkata'): string {
  if (!t) return '—';
  return DateTime.fromJSDate(new Date(t), { zone: timezone }).toFormat('d LLL, h:mm a');
}

/** IST calendar date (YYYY-MM-DD) for a moment in time. */
export function localDate(t: Date, timezone = 'Asia/Kolkata'): string {
  return DateTime.fromJSDate(t, { zone: timezone }).toISODate()!;
}
