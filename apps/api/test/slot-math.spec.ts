import { computeSlots, fitsSchedule, localDateOf, workingWindows } from '../src/modules/availability/slot-math.js';

const TZ = 'Africa/Casablanca';
const iso = (d: Date) => d.toISOString();

describe('workingWindows: local hours -> UTC using the IANA zone', () => {
  it('Morocco summer 2026 was UTC+1: 09:00 local = 08:00Z', () => {
    // 2026-05-04 is a Monday
    const [w] = workingWindows('2026-05-04', TZ, [{ weekday: 1, start: '09:00', end: '18:00' }]);
    expect(iso(w.start)).toBe('2026-05-04T08:00:00.000Z');
    expect(iso(w.end)).toBe('2026-05-04T17:00:00.000Z');
  });

  it('Morocco returned to plain GMT on 2026-09-20: 09:00 local = 09:00Z', () => {
    // 2026-12-14 is a Monday
    const [w] = workingWindows('2026-12-14', TZ, [{ weekday: 1, start: '09:00', end: '18:00' }]);
    expect(iso(w.start)).toBe('2026-12-14T09:00:00.000Z');
  });

  it('only uses rows for the matching ISO weekday and supports split shifts', () => {
    const ws = workingWindows('2026-12-14', TZ, [
      { weekday: 1, start: '14:00', end: '19:00' },
      { weekday: 1, start: '09:00', end: '12:30' },
      { weekday: 2, start: '09:00', end: '18:00' },
    ]);
    expect(ws.map((w) => [iso(w.start), iso(w.end)])).toEqual([
      ['2026-12-14T09:00:00.000Z', '2026-12-14T12:30:00.000Z'],
      ['2026-12-14T14:00:00.000Z', '2026-12-14T19:00:00.000Z'],
    ]);
  });

  it('a day off produces no windows', () => {
    expect(workingWindows('2026-12-13', TZ, [{ weekday: 1, start: '09:00', end: '18:00' }])).toEqual([]);
  });
});

describe('computeSlots', () => {
  const windows = [{ start: new Date('2026-12-14T09:00:00Z'), end: new Date('2026-12-14T11:00:00Z') }];
  const base = { windows, busy: [], durationMinutes: 30, stepMinutes: 15, notBefore: new Date('2026-01-01T00:00:00Z') };

  it('steps through the window and never overruns its end', () => {
    const s = computeSlots(base).map(iso);
    expect(s[0]).toBe('2026-12-14T09:00:00.000Z');
    expect(s[s.length - 1]).toBe('2026-12-14T10:30:00.000Z');
    expect(s).toHaveLength(7);
  });

  it('removes slots that overlap a booking but keeps back-to-back ones', () => {
    const busy = [{ start: new Date('2026-12-14T09:30:00Z'), end: new Date('2026-12-14T10:00:00Z') }];
    const s = computeSlots({ ...base, busy }).map(iso);
    expect(s).toContain('2026-12-14T09:00:00.000Z');   // ends exactly at 09:30
    expect(s).not.toContain('2026-12-14T09:15:00.000Z');
    expect(s).not.toContain('2026-12-14T09:45:00.000Z');
    expect(s).toContain('2026-12-14T10:00:00.000Z');   // starts exactly at 10:00
  });

  it('drops past slots', () => {
    const s = computeSlots({ ...base, notBefore: new Date('2026-12-14T10:01:00Z') }).map(iso);
    expect(s).toEqual(['2026-12-14T10:15:00.000Z', '2026-12-14T10:30:00.000Z']);
  });
});

describe('fitsSchedule', () => {
  const windows = [{ start: new Date('2026-12-14T09:00:00Z'), end: new Date('2026-12-14T12:00:00Z') }];
  it('accepts a range inside a window and rejects one crossing its edge or time off', () => {
    expect(fitsSchedule({ start: new Date('2026-12-14T11:30:00Z'), end: new Date('2026-12-14T12:00:00Z') }, windows, [])).toBe(true);
    expect(fitsSchedule({ start: new Date('2026-12-14T11:45:00Z'), end: new Date('2026-12-14T12:15:00Z') }, windows, [])).toBe(false);
    const off = [{ start: new Date('2026-12-14T10:00:00Z'), end: new Date('2026-12-14T11:00:00Z') }];
    expect(fitsSchedule({ start: new Date('2026-12-14T10:30:00Z'), end: new Date('2026-12-14T11:00:00Z') }, windows, off)).toBe(false);
  });
});

describe('localDateOf', () => {
  it('uses the tenant timezone, not UTC, to pick the calendar day', () => {
    expect(localDateOf(new Date('2026-05-04T23:30:00Z'), TZ)).toBe('2026-05-05'); // 00:30 local (UTC+1)
    expect(localDateOf(new Date('2026-12-14T23:30:00Z'), TZ)).toBe('2026-12-14'); // 23:30 local (UTC+0)
  });
});
