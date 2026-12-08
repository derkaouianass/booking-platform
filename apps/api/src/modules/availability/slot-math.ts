import { DateTime } from 'luxon';

export interface LocalHours { weekday: number; start: string; end: string } // "HH:mm" local
export interface Range { start: Date; end: Date }

/**
 * Turns the weekly local schedule into absolute UTC windows for one local
 * calendar date. Uses the IANA zone, so DST and Morocco's offset changes
 * (Ramadan, the 2026 return to GMT) are applied per date, never hardcoded.
 */
export function workingWindows(localDate: string, timezone: string, hours: LocalHours[]): Range[] {
  const day = DateTime.fromISO(localDate, { zone: timezone });
  if (!day.isValid) throw new Error(`Invalid date ${localDate}`);
  return hours
    .filter((h) => h.weekday === day.weekday)
    .map((h) => ({
      start: DateTime.fromISO(`${localDate}T${h.start}`, { zone: timezone }).toJSDate(),
      end: DateTime.fromISO(`${localDate}T${h.end}`, { zone: timezone }).toJSDate(),
    }))
    .filter((r) => r.start < r.end)
    .sort((a, b) => +a.start - +b.start);
}

export const overlaps = (a: Range, b: Range) => a.start < b.end && b.start < a.end;

/**
 * Bookable start times: [t, t + duration) must fit inside a working window,
 * must not overlap any busy range, and t must not be before notBefore.
 */
export function computeSlots(opts: {
  windows: Range[];
  busy: Range[];
  durationMinutes: number;
  stepMinutes: number;
  notBefore: Date;
}): Date[] {
  const dur = opts.durationMinutes * 60_000;
  const step = opts.stepMinutes * 60_000;
  const out: Date[] = [];
  for (const w of opts.windows) {
    for (let t = +w.start; t + dur <= +w.end; t += step) {
      const slot = { start: new Date(t), end: new Date(t + dur) };
      if (slot.start < opts.notBefore) continue;
      if (opts.busy.some((b) => overlaps(slot, b))) continue;
      out.push(slot.start);
    }
  }
  return out;
}

/** True when [start, end) lies entirely inside one window and avoids every blocked range. */
export function fitsSchedule(range: Range, windows: Range[], blocked: Range[]): boolean {
  return windows.some((w) => w.start <= range.start && range.end <= w.end) && !blocked.some((b) => overlaps(range, b));
}

export const localDateOf = (instant: Date, timezone: string) =>
  DateTime.fromJSDate(instant, { zone: timezone }).toISODate()!;

