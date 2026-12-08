/**
 * Display helpers. Everything the API returns is UTC; we only convert to the
 * shop's timezone here, at display time. Digits stay Latin (0-9), as is usual in Morocco.
 */
import type { Lang } from './i18n';

const INTL_LOCALE: Record<Lang, string> = { ar: 'ar-MA-u-nu-latn', fr: 'fr-MA' };

/** 5000 cents -> "50 درهم" / "50 DH". Decimals only when needed: 2550 -> "25.50". */
export function formatPrice(cents: number, lang: Lang): string {
  const amount = cents % 100 === 0 ? String(cents / 100) : (cents / 100).toFixed(2);
  return lang === 'ar' ? `${amount} درهم` : `${amount} DH`;
}

export function formatDuration(minutes: number, lang: Lang): string {
  if (lang === 'fr') return minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} h${minutes % 60 ? ` ${minutes % 60}` : ''}`;
  if (minutes < 60) return `${minutes} دقيقة`;
  const h = Math.floor(minutes / 60), m = minutes % 60;
  const hours = h === 1 ? 'ساعة' : h === 2 ? 'ساعتان' : `${h} ساعات`;
  return m ? `${hours} و${m} دقيقة` : hours;
}

/** "2026-12-10T09:00:00Z" in Africa/Casablanca -> "09:00". */
export function formatTime(iso: string, timeZone: string, lang: Lang): string {
  return new Intl.DateTimeFormat(INTL_LOCALE[lang], { timeZone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
    .format(new Date(iso));
}

/** Long date of an instant, in the shop's timezone: "الخميس 10 دجنبر". */
export function formatInstantDate(iso: string, timeZone: string, lang: Lang): string {
  return formatParts(new Date(iso), timeZone, lang);
}

/** Label of a local calendar date "2026-12-10" (no timezone math needed). */
export function formatLocalDate(localDate: string, lang: Lang): string {
  return formatParts(new Date(`${localDate}T12:00:00Z`), 'UTC', lang);
}

function formatParts(d: Date, timeZone: string, lang: Lang) {
  const weekday = new Intl.DateTimeFormat(INTL_LOCALE[lang], { timeZone, weekday: 'long' }).format(d);
  const day = new Intl.DateTimeFormat('en', { timeZone, day: 'numeric' }).format(d);
  const month = Number(new Intl.DateTimeFormat('en', { timeZone, month: 'numeric' }).format(d));
  return `${weekday} ${day} ${MONTHS[lang][month - 1]}`;
}

/** Moroccan month names (Intl uses the Middle-East names: ديسمبر, not دجنبر). */
const MONTHS: Record<Lang, string[]> = {
  ar: ['يناير', 'فبراير', 'مارس', 'أبريل', 'ماي', 'يونيو', 'يوليوز', 'غشت', 'شتنبر', 'أكتوبر', 'نونبر', 'دجنبر'],
  fr: ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre'],
};

/** Today's calendar date in the shop's timezone, as "YYYY-MM-DD". */
export function localToday(timeZone: string, now = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
}

/** The next `count` local dates starting from `from` ("YYYY-MM-DD"). Pure calendar math. */
export function nextDates(from: string, count: number): string[] {
  const [y, m, d] = from.split('-').map(Number);
  return Array.from({ length: count }, (_, i) => new Date(Date.UTC(y, m - 1, d + i)).toISOString().slice(0, 10));
}

/**
 * Light check of a Moroccan mobile number before calling the API (the API normalizes for real).
 * Accepts 0612345678, 06 12 34 56 78, +212612345678, 00212612345678, 212612345678.
 */
export function isMoroccanMobile(raw: string): boolean {
  const digits = raw.replace(/[\s.\-()]/g, '');
  return /^(?:0|\+212|00212|212)[67]\d{8}$/.test(digits);
}

// ---------- dashboard: converting between the shop's wall clock and UTC ----------

/** Wall-clock parts of an instant in a timezone. */
function zonedParts(ms: number, timeZone: string) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
  }).formatToParts(new Date(ms));
  const get = (type: string) => Number(parts.find((p) => p.type === type)!.value);
  return { y: get('year'), m: get('month'), d: get('day'), h: get('hour'), min: get('minute'), s: get('second') };
}

/** Offset of the timezone from UTC at an instant, in ms (Casablanca: 0 since Sept 2026, +1h before). */
function offsetMs(ms: number, timeZone: string) {
  const p = zonedParts(ms, timeZone);
  return Date.UTC(p.y, p.m - 1, p.d, p.h, p.min, p.s) - Math.floor(ms / 1000) * 1000;
}

/** "2026-12-14" + "09:30" in the shop's timezone -> the UTC instant. */
export function zonedToUtc(localDate: string, hhmm: string, timeZone: string): Date {
  const [y, m, d] = localDate.split('-').map(Number);
  const [h, min] = hhmm.split(':').map(Number);
  const wall = Date.UTC(y, m - 1, d, h, min);
  let t = wall - offsetMs(wall, timeZone);
  const second = wall - offsetMs(t, timeZone); // around a DST change the first guess can be off by the shift
  if (second !== t) t = second;
  return new Date(t);
}

/** Local calendar date of an instant in the shop's timezone. */
export function localDateOf(iso: string | Date, timeZone: string): string {
  return localToday(timeZone, new Date(iso));
}

/** Minutes since local midnight of an instant (09:30 -> 570). */
export function minutesOfDay(iso: string, timeZone: string): number {
  const p = zonedParts(Date.parse(iso), timeZone);
  return p.h * 60 + p.min;
}

/** ISO weekday of a local date: 1 = Monday ... 7 = Sunday. */
export function isoWeekday(localDate: string): number {
  return new Date(`${localDate}T12:00:00Z`).getUTCDay() || 7;
}

/** Adds (or removes) days to a local date. Pure calendar math. */
export function shiftDays(localDate: string, days: number): string {
  const [y, m, d] = localDate.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

/** Monday of the week of a local date. */
export function startOfWeek(localDate: string): string {
  return shiftDays(localDate, 1 - isoWeekday(localDate));
}

/** "09:30" -> 570 */
export const hhmmToMinutes = (hhmm: string) => {
  const [h, m] = hhmm.split(':').map(Number);
  return h * 60 + m;
};

/** 570 -> "09:30" */
export const minutesToHhmm = (min: number) =>
  `${String(Math.floor(min / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`;

/** Local "0612345678" view of an E.164 Moroccan number; other countries stay as they are. */
export function displayPhone(e164: string): string {
  return e164.startsWith('+212') ? `0${e164.slice(4)}` : e164;
}

/** wa.me link: digits only, with the country code. */
export function whatsappLink(e164: string, text?: string): string {
  return `https://wa.me/${e164.replace(/\D/g, '')}${text ? `?text=${encodeURIComponent(text)}` : ''}`;
}

/** What the owner types, "50" or "25,5" dirhams -> cents. null when it is not a price. */
export function dhToCents(value: string): number | null {
  const n = Number(value.replace(',', '.').trim());
  return value.trim() !== '' && Number.isFinite(n) && n >= 0 ? Math.round(n * 100) : null;
}
