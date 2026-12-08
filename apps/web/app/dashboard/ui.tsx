'use client';

import { useEffect, useState } from 'react';
import { ApiError, apiCall } from '@/lib/api';
import type { DashDict } from '@/lib/dashboard/i18n';
import type { BookingStatus } from '@/lib/dashboard/types';
import { displayPhone, formatLocalDate, formatTime, whatsappLink } from '@/lib/format';
import type { Lang } from '@/lib/i18n';
import type { Slot } from '@/lib/types';

/** One message for any failed call, in the dashboard language. */
export function errorText(e: unknown, t: DashDict, lang: Lang): string {
  if (e instanceof ApiError) {
    if (e.code === 'NETWORK' || e.status === 502 || (e.status === 503 && !e.code)) return t.networkError;
    if (e.code === 'SLOT_TAKEN') return t.slotTaken;
    if (e.code === 'PLAN_LIMIT_STAFF') return t.planStaffLimit;
    if (e.code === 'PLAN_LIMIT_BOOKINGS') return t.bookingLimitReached;
    // The API answers in Arabic.
    if (lang === 'ar' && e.message) return e.message;
  }
  return t.genericError;
}

const PATHS: Record<string, string> = {
  calendar: 'M7 3v3M17 3v3M4 9h16M5 5h14a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1Z',
  users: 'M16 19v-1a4 4 0 0 0-4-4H7a4 4 0 0 0-4 4v1M9.5 10a3 3 0 1 0 0-6 3 3 0 0 0 0 6ZM21 19v-1a4 4 0 0 0-3-3.9M15.5 4.1a3 3 0 0 1 0 5.8',
  chart: 'M4 20V10M10 20V4M16 20v-7M22 20H2',
  scissors: 'M6 9a3 3 0 1 0 0-6 3 3 0 0 0 0 6ZM6 21a3 3 0 1 0 0-6 3 3 0 0 0 0 6ZM20 4 8.1 15.9M14.5 14.5 20 20M8.1 8.1 12 12',
  clock: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18ZM12 7v5l3 2',
  shop: 'M3 9l1.5-5h15L21 9M3 9v11h18V9M3 9h18M9 20v-6h6v6',
  external: 'M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5',
  plus: 'M12 5v14M5 12h14',
  phone: 'M5 4h4l2 5-2.5 1.5a11 11 0 0 0 5 5L15 13l5 2v4a2 2 0 0 1-2 2A16 16 0 0 1 3 6a2 2 0 0 1 2-2',
  chat: 'M4 20l1.3-3.9A8 8 0 1 1 8 19.3L4 20Z',
  prev: 'M15 18l-6-6 6-6',
  next: 'M9 18l6-6-6-6',
  close: 'M6 6l12 12M18 6 6 18',
};

/** Small line icons. prev/next follow the reading direction (flipped in RTL by CSS). */
export function Icon({ name, size = 20 }: { name: keyof typeof PATHS | string; size?: number }) {
  return (
    <svg className={`icon icon-${name}`} width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor"
      strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d={PATHS[name]} />
    </svg>
  );
}

export function statusLabel(s: BookingStatus, t: DashDict) {
  return { confirmed: t.statusConfirmed, completed: t.statusCompleted, no_show: t.statusNoShow, cancelled: t.statusCancelled }[s];
}

export function StatusBadge({ status, t }: { status: BookingStatus; t: DashDict }) {
  return <span className={`badge st-${status}`}>{statusLabel(status, t)}</span>;
}

/** Bottom sheet on phones, centered dialog on wide screens. */
export function Sheet({ title, onClose, children, t }: { title: string; onClose: () => void; children: React.ReactNode; t: DashDict }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('keydown', onKey);
    document.body.classList.add('no-scroll');
    return () => { document.removeEventListener('keydown', onKey); document.body.classList.remove('no-scroll'); };
  }, [onClose]);
  return (
    <div className="sheet-backdrop" onClick={onClose}>
      <div className="sheet" role="dialog" aria-modal="true" aria-label={title} onClick={(e) => e.stopPropagation()}>
        <div className="sheet-head">
          <h2>{title}</h2>
          <button className="icon-btn" onClick={onClose} aria-label={t.close}><Icon name="close" /></button>
        </div>
        <div className="sheet-body">{children}</div>
      </div>
    </div>
  );
}

export function ContactLinks({ phone, t }: { phone: string; t: DashDict }) {
  return (
    <div className="row start">
      <a className="btn small-btn" href={`tel:${phone}`}><Icon name="phone" size={18} /> {t.call}</a>
      <a className="btn small-btn" href={whatsappLink(phone)} target="_blank" rel="noreferrer"><Icon name="chat" size={18} /> {t.whatsapp}</a>
    </div>
  );
}

export const PhoneText = ({ phone }: { phone: string }) => <bdi dir="ltr">{displayPhone(phone)}</bdi>;

/** Horizontal list of days (today first). */
export function DayStrip({ days, value, onChange, lang, t }: {
  days: string[]; value: string; onChange: (d: string) => void; lang: Lang; t: DashDict;
}) {
  return (
    <div className="days" role="listbox">
      {days.map((d, i) => {
        const [weekday, num, month] = formatLocalDate(d, lang).split(' ');
        return (
          <button type="button" key={d} role="option" aria-selected={d === value} className={`day ${d === value ? 'selected' : ''}`} onClick={() => onChange(d)}>
            <span className="small">{i === 0 ? t.today : weekday}</span>
            <strong>{num}</strong>
            <span className="small muted">{month}</span>
          </button>
        );
      })}
    </div>
  );
}

/** Free start times from the public availability endpoint (same rules as the booking page). */
export function SlotGrid({ slug, serviceId, staffId, day, tz, lang, t, selected, onPick }: {
  slug: string; serviceId: string; staffId?: string; day: string; tz: string; lang: Lang; t: DashDict;
  selected: string | null; onPick: (s: Slot) => void;
}) {
  const [slots, setSlots] = useState<Slot[] | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let alive = true;
    setSlots(null);
    setFailed(false);
    const q = new URLSearchParams({ serviceId, date: day });
    if (staffId) q.set('staffId', staffId);
    apiCall<{ slots: Slot[] }>(`/public/tenants/${slug}/availability?${q}`)
      .then((r) => { if (alive) setSlots(r.slots); })
      .catch(() => { if (alive) setFailed(true); });
    return () => { alive = false; };
  }, [slug, serviceId, staffId, day]);
  if (failed) return <p className="error">{t.networkError}</p>;
  if (!slots) return <p className="muted">{t.loading}</p>;
  if (!slots.length) return <p className="muted">{t.noSlots}</p>;
  return (
    <ul className="slots">
      {slots.map((s) => (
        <li key={s.startsAt}>
          <button type="button" className={`slot ${selected === s.startsAt ? 'selected' : ''}`} onClick={() => onPick(s)} dir="ltr">
            {formatTime(s.startsAt, tz, lang)}
          </button>
        </li>
      ))}
    </ul>
  );
}

/** Simple "x / max" usage bar. */
/** `alarm`: turn orange then red near the limit (bookings); a full staff seat is normal, not a warning. */
export function Meter({ value, max, label, unlimited, alarm = false }: { value: number; max: number | null; label: string; unlimited: string; alarm?: boolean }) {
  const pct = max ? Math.min(100, Math.round((value / max) * 100)) : 0;
  return (
    <div className="meter">
      <div className="meter-head"><span>{label}</span><strong dir="ltr">{max ? `${value} / ${max}` : `${value} · ${unlimited}`}</strong></div>
      {max !== null && <div className="meter-track"><div className={`meter-fill ${!alarm ? '' : pct >= 100 ? 'full' : pct >= 80 ? 'warn' : ''}`} style={{ width: `${pct}%` }} /></div>}
    </div>
  );
}
