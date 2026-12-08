import { describe, expect, it } from 'vitest';
import { formatDuration, formatLocalDate, formatPrice, formatTime, isMoroccanMobile, localToday, nextDates } from '../lib/format';

describe('prices (API stores cents, MAD)', () => {
  it('shows whole dirhams without decimals', () => {
    expect(formatPrice(5000, 'ar')).toBe('50 درهم');
    expect(formatPrice(5000, 'fr')).toBe('50 DH');
  });
  it('keeps centimes when there are some', () => expect(formatPrice(2550, 'ar')).toBe('25.50 درهم'));
});

describe('times are shown in the shop timezone', () => {
  it('Casablanca is UTC+0 since 20 Sept 2026', () => {
    expect(formatTime('2026-12-10T09:00:00Z', 'Africa/Casablanca', 'ar')).toBe('09:00');
  });
  it('and was UTC+1 before (May 2026)', () => {
    expect(formatTime('2026-05-12T08:00:00Z', 'Africa/Casablanca', 'ar')).toBe('09:00');
  });
  it('uses Latin digits and Moroccan month names', () => {
    expect(formatLocalDate('2026-12-10', 'ar')).toBe('الخميس 10 دجنبر');
    expect(formatLocalDate('2026-08-03', 'fr')).toBe('lundi 3 août');
  });
  it('today is the local date, not the UTC one', () => {
    // 23:30 UTC on 9 Dec is already 10 Dec in Dubai (UTC+4).
    expect(localToday('Asia/Dubai', new Date('2026-12-09T23:30:00Z'))).toBe('2026-12-10');
    expect(localToday('Africa/Casablanca', new Date('2026-12-09T23:30:00Z'))).toBe('2026-12-09');
  });
  it('lists the next days across month ends', () => {
    expect(nextDates('2026-12-30', 3)).toEqual(['2026-12-30', '2026-12-31', '2027-01-01']);
  });
});

describe('durations', () => {
  it('reads naturally in Arabic', () => {
    expect(formatDuration(30, 'ar')).toBe('30 دقيقة');
    expect(formatDuration(60, 'ar')).toBe('ساعة');
    expect(formatDuration(90, 'ar')).toBe('ساعة و30 دقيقة');
  });
});

describe('Moroccan mobile numbers', () => {
  it.each(['0612345678', '06 12 34 56 78', '0712345678', '+212612345678', '00212612345678', '212 6 12 34 56 78'])('accepts %s', (n) =>
    expect(isMoroccanMobile(n)).toBe(true));
  it.each(['0512345678', '061234567', '+33612345678', 'abc'])('rejects %s', (n) => expect(isMoroccanMobile(n)).toBe(false));
});

describe('dashboard time helpers', () => {
  it('converts the shop wall clock to UTC, before and after Morocco left summer time', async () => {
    const { zonedToUtc, minutesOfDay, localDateOf } = await import('../lib/format');
    expect(zonedToUtc('2026-12-14', '09:30', 'Africa/Casablanca').toISOString()).toBe('2026-12-14T09:30:00.000Z');
    expect(zonedToUtc('2026-05-12', '09:00', 'Africa/Casablanca').toISOString()).toBe('2026-05-12T08:00:00.000Z');
    expect(zonedToUtc('2026-07-01', '00:00', 'Europe/Paris').toISOString()).toBe('2026-06-30T22:00:00.000Z');
    expect(minutesOfDay('2026-05-12T08:00:00Z', 'Africa/Casablanca')).toBe(540);
    expect(localDateOf('2026-06-30T22:30:00Z', 'Europe/Paris')).toBe('2026-07-01');
  });
  it('does calendar math on local dates', async () => {
    const { isoWeekday, shiftDays, startOfWeek } = await import('../lib/format');
    expect(isoWeekday('2026-12-14')).toBe(1);
    expect(isoWeekday('2026-12-13')).toBe(7);
    expect(shiftDays('2026-12-30', 3)).toBe('2027-01-02');
    expect(startOfWeek('2026-12-13')).toBe('2026-12-07');
    expect(startOfWeek('2026-12-14')).toBe('2026-12-14');
  });
  it('shows Moroccan numbers in the local format', async () => {
    const { displayPhone, whatsappLink } = await import('../lib/format');
    expect(displayPhone('+212612345678')).toBe('0612345678');
    expect(whatsappLink('+212612345678')).toBe('https://wa.me/212612345678');
  });
});
