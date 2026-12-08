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
