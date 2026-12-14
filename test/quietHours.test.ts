import { describe, it, expect } from 'vitest';
import { nextAllowedTime, isAllowed } from '../server/quietHours.js';

const IST = { start: 8, end: 20, timezone: 'Asia/Kolkata' };
// Helper: build a Date from an IST wall-clock time, independent of the machine's timezone.
const ist = (s: string) => new Date(`${s}+05:30`);

describe('quiet hours (IST, 08:00-20:00)', () => {
  it('sends immediately inside the window', () => {
    expect(nextAllowedTime(ist('2026-12-14T12:30:00'), IST)).toEqual(ist('2026-12-14T12:30:00'));
  });

  it('a reminder due at 10 PM goes out at 8 AM the next day', () => {
    expect(nextAllowedTime(ist('2026-12-14T22:00:00'), IST)).toEqual(ist('2026-12-15T08:00:00'));
  });

  it('exactly 8 PM is already quiet', () => {
    expect(nextAllowedTime(ist('2026-12-14T20:00:00'), IST)).toEqual(ist('2026-12-15T08:00:00'));
  });

  it('early morning waits for 8 AM the same day', () => {
    expect(nextAllowedTime(ist('2026-12-15T03:10:00'), IST)).toEqual(ist('2026-12-15T08:00:00'));
  });

  it('after midnight IST but still "yesterday" in UTC is handled', () => {
    // 00:30 IST on the 15th = 19:00 UTC on the 14th.
    expect(nextAllowedTime(new Date('2026-12-14T19:00:00Z'), IST)).toEqual(ist('2026-12-15T08:00:00'));
  });

  it('8:00 AM sharp is allowed', () => {
    expect(isAllowed(ist('2026-12-15T08:00:00'), IST)).toBe(true);
  });

  it('crosses month and year boundaries', () => {
    expect(nextAllowedTime(ist('2026-12-31T23:00:00'), IST)).toEqual(ist('2027-01-01T08:00:00'));
  });

  it('respects a different (e.g. per-parent) timezone', () => {
    const dubai = { start: 8, end: 20, timezone: 'Asia/Dubai' };
    // 07:00 in Dubai -> 08:00 Dubai = 09:30 IST
    expect(nextAllowedTime(new Date('2026-12-15T03:00:00Z'), dubai)).toEqual(ist('2026-12-15T09:30:00'));
  });
});
