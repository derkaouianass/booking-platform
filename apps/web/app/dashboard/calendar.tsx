'use client';

import Link from 'next/link';
import { useCallback, useEffect, useMemo, useState } from 'react';
import type { DashBooking, DashStaff } from '@/lib/dashboard/types';
import {
  formatDuration, formatInstantDate, formatLocalDate, formatPrice, formatTime, hhmmToMinutes, isMoroccanMobile, isoWeekday,
  localToday, minutesOfDay, minutesToHhmm, nextDates, shiftDays, startOfWeek, zonedToUtc,
} from '@/lib/format';
import { useDash } from './shell';
import { ContactLinks, DayStrip, Icon, PhoneText, Sheet, SlotGrid, StatusBadge, errorText } from './ui';

type View = 'day' | 'week';
const PX_PER_MIN = 1.2; // 72 px per hour

export default function Calendar() {
  const { t, lang, info, api, services, staff, isOwner } = useDash();
  const tz = info.tenant.timezone;
  const today = localToday(tz);
  const [view, setView] = useState<View>('day');
  const [date, setDate] = useState(today);
  const [staffFilter, setStaffFilter] = useState<string>('all');
  const [showCancelled, setShowCancelled] = useState(false);
  const [bookings, setBookings] = useState<DashBooking[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<DashBooking | null>(null);
  const [creating, setCreating] = useState(false);
  const [version, setVersion] = useState(0);

  const start = view === 'day' ? date : startOfWeek(date);
  const days = view === 'day' ? [date] : nextDates(start, 7);
  const end = shiftDays(start, days.length);

  useEffect(() => {
    let alive = true;
    setError(null);
    const q = new URLSearchParams({ from: zonedToUtc(start, '00:00', tz).toISOString(), to: zonedToUtc(end, '00:00', tz).toISOString() });
    if (staffFilter !== 'all') q.set('staffId', staffFilter);
    api<DashBooking[]>(`/tenants/${info.tenant.id}/bookings?${q}`)
      .then((b) => { if (alive) setBookings(b); })
      .catch((e) => { if (alive) setError(errorText(e, t, lang)); });
    return () => { alive = false; };
  }, [api, info.tenant.id, start, end, tz, staffFilter, version, t, lang]);

  const refresh = useCallback(() => setVersion((v) => v + 1), []);
  const serviceName = (id: string) => services.find((s) => s.id === id)?.name ?? '—';
  const staffName = (id: string) => staff.find((s) => s.id === id)?.displayName ?? '—';

  // Staff role: only their own column. Owner: everyone active, plus anyone with a booking in view.
  const visibleStaff = useMemo(() => {
    const own = info.role === 'staff' ? staff.filter((s) => s.id === info.staffId) : staff;
    const withBookings = new Set((bookings ?? []).map((b) => b.staffId));
    return own.filter((s) => (staffFilter === 'all' || s.id === staffFilter) && (s.active || withBookings.has(s.id)));
  }, [staff, info, staffFilter, bookings]);

  const shown = (bookings ?? []).filter((b) => showCancelled || b.status !== 'cancelled');
  const cancelledCount = (bookings ?? []).filter((b) => b.status === 'cancelled').length;
  const limits = info.plan.limits;
  const nearLimit = limits.maxBookingsPerMonth !== null && info.plan.usage.bookingsThisMonth >= limits.maxBookingsPerMonth * 0.8;

  return (
    <div className="stack">
      {isOwner && services.length === 0 && (
        <section className="card onboard">
          <h2>{t.onboardTitle}</h2>
          <ol>
            <li><Link href="/dashboard/services">{t.onboardServices}</Link></li>
            <li><Link href="/dashboard/team">{t.onboardHours}</Link></li>
            <li><Link href="/dashboard/shop">{t.onboardShare}</Link></li>
          </ol>
        </section>
      )}
      {isOwner && nearLimit && (
        <p className="banner">
          {info.plan.usage.bookingsThisMonth >= limits.maxBookingsPerMonth! ? t.bookingLimitReached : t.bookingLimitNear}{' '}
          <Link href="/dashboard/shop">{t.plan}</Link>
        </p>
      )}

      <div className="toolbar">
        <div className="seg" role="tablist">
          {(['day', 'week'] as const).map((v) => (
            <button key={v} role="tab" aria-selected={view === v} className={view === v ? 'on' : ''} onClick={() => setView(v)}>
              {v === 'day' ? t.day : t.week}
            </button>
          ))}
        </div>
        <div className="datenav">
          <button className="icon-btn flip" aria-label={t.prev} onClick={() => setDate(shiftDays(date, view === 'day' ? -1 : -7))}><Icon name="prev" /></button>
          <button className="chip" onClick={() => setDate(today)} disabled={days.includes(today)}>{t.today}</button>
          <button className="icon-btn flip" aria-label={t.next} onClick={() => setDate(shiftDays(date, view === 'day' ? 1 : 7))}><Icon name="next" /></button>
        </div>
        {services.some((s) => s.active) && (
          <button className="btn primary small-btn" onClick={() => setCreating(true)}><Icon name="plus" size={18} /> {t.newBooking}</button>
        )}
      </div>

      <div className="cal-title">
        <h1>
          {view === 'day'
            ? `${date === today ? `${t.today} · ` : ''}${formatLocalDate(date, lang)}`
            : `${formatLocalDate(start, lang).split(' ').slice(1).join(' ')} – ${formatLocalDate(shiftDays(end, -1), lang).split(' ').slice(1).join(' ')}`}
        </h1>
        {bookings && (
          <span className="muted small">
            {bookings.length - cancelledCount} {t.bookingsCount}
            {cancelledCount > 0 && <> · <button className="link small" onClick={() => setShowCancelled(!showCancelled)}>
              {cancelledCount} {t.cancelledCount} ({showCancelled ? t.hideCancelled : t.showCancelled})
            </button></>}
          </span>
        )}
      </div>

      {info.role === 'owner' && staff.filter((s) => s.active).length > 1 && (
        <div className="chips" role="group">
          {[{ id: 'all', displayName: t.allStaff }, ...staff.filter((s) => s.active)].map((s) => (
            <button key={s.id} className={`chip ${staffFilter === s.id ? 'on' : ''}`} onClick={() => setStaffFilter(s.id)}>{s.displayName}</button>
          ))}
        </div>
      )}

      {error && <p className="error" role="alert">{error}</p>}
      {!bookings && !error && <p className="muted">{t.loading}</p>}
      {bookings && view === 'day' && (
        <DayGrid date={date} tz={tz} staff={visibleStaff} bookings={shown} isToday={date === today}
          onOpen={setSelected} serviceName={serviceName} />
      )}
      {bookings && view === 'week' && (
        <WeekAgenda days={days} tz={tz} bookings={shown} today={today} onOpen={setSelected} onPickDay={(d) => { setDate(d); setView('day'); }}
          serviceName={serviceName} staffName={staffName} showStaff={visibleStaff.length > 1} />
      )}

      {selected && (
        <BookingSheet booking={selected} onClose={() => setSelected(null)}
          onChanged={(b) => { setSelected(b); refresh(); }} />
      )}
      {creating && (
        <NewBookingSheet defaultDay={date < today ? today : date} onClose={() => setCreating(false)}
          onCreated={(b) => { setCreating(false); setDate(localToday(tz, new Date(b.startsAt))); setView('day'); refresh(); }} />
      )}
    </div>
  );
}

// ---------- day view: one column per staff member ----------

function DayGrid({ date, tz, staff, bookings, isToday, onOpen, serviceName }: {
  date: string; tz: string; staff: DashStaff[]; bookings: DashBooking[]; isToday: boolean;
  onOpen: (b: DashBooking) => void; serviceName: (id: string) => string;
}) {
  const { t, lang } = useDash();
  const weekday = isoWeekday(date);
  const windows = (s: DashStaff) => s.workingHours.filter((h) => h.weekday === weekday);

  // Hours shown: working hours of the visible staff and every booking, rounded to whole hours.
  let first = Infinity, last = -Infinity;
  for (const s of staff) for (const w of windows(s)) { first = Math.min(first, hhmmToMinutes(w.start)); last = Math.max(last, hhmmToMinutes(w.end)); }
  for (const b of bookings) { first = Math.min(first, minutesOfDay(b.startsAt, tz)); last = Math.max(last, minutesOfDay(b.startsAt, tz) + minutesBetween(b)); }
  if (!isFinite(first)) { first = 9 * 60; last = 19 * 60; }
  first = Math.floor(first / 60) * 60;
  last = Math.min(24 * 60, Math.ceil(last / 60) * 60);
  const height = (last - first) * PX_PER_MIN;
  const hours = Array.from({ length: (last - first) / 60 + 1 }, (_, i) => first + i * 60);
  const nowMin = isToday ? minutesOfDay(new Date().toISOString(), tz) : -1;

  if (!staff.length) return <p className="muted">{t.noBookingsDay}</p>;
  return (
    <div className="daygrid-wrap">
      <div className="daygrid" style={{ ['--cols' as string]: staff.length }}>
        <div className="dg-corner" />
        {staff.map((s) => (
          <div key={s.id} className="dg-head">
            <strong>{s.displayName}</strong>
            {!windows(s).length && <span className="muted small"> · {t.closedDay}</span>}
          </div>
        ))}
        <div className="dg-gutter" style={{ height }}>
          {hours.map((m) => (
            <span key={m} style={{ top: (m - first) * PX_PER_MIN }} dir="ltr">{minutesToHhmm(m)}</span>
          ))}
        </div>
        {staff.map((s) => (
          <div key={s.id} className="dg-col" style={{ height }}>
            {hours.map((m) => <div key={m} className="dg-line" style={{ top: (m - first) * PX_PER_MIN }} />)}
            {windows(s).map((w) => (
              <div key={w.start} className="dg-open" style={{
                top: (hhmmToMinutes(w.start) - first) * PX_PER_MIN, height: (hhmmToMinutes(w.end) - hhmmToMinutes(w.start)) * PX_PER_MIN,
              }} />
            ))}
            {bookings.filter((b) => b.staffId === s.id).map((b) => {
              const top = (minutesOfDay(b.startsAt, tz) - first) * PX_PER_MIN;
              const h = Math.max(minutesBetween(b) * PX_PER_MIN - 2, 22);
              return (
                <button key={b.id} className={`dg-booking st-${b.status} ${h < 44 ? 'compact' : ''}`} style={{ top, height: h }} onClick={() => onOpen(b)}>
                  <span className="dg-time" dir="ltr">{formatTime(b.startsAt, tz, lang)}</span>
                  <strong>{b.customerName || <PhoneText phone={b.customerPhone} />}</strong>
                  <span className="dg-svc">{serviceName(b.serviceId)}</span>
                </button>
              );
            })}
            {nowMin >= first && nowMin <= last && <div className="dg-now" style={{ top: (nowMin - first) * PX_PER_MIN }} />}
          </div>
        ))}
      </div>
      {!bookings.length && <p className="muted center-text">{t.noBookingsDay}</p>}
    </div>
  );
}

const minutesBetween = (b: DashBooking) => (Date.parse(b.endsAt) - Date.parse(b.startsAt)) / 60_000;

// ---------- week view: agenda grouped by day (reads well on a phone) ----------

function WeekAgenda({ days, tz, bookings, today, onOpen, onPickDay, serviceName, staffName, showStaff }: {
  days: string[]; tz: string; bookings: DashBooking[]; today: string; onOpen: (b: DashBooking) => void; onPickDay: (d: string) => void;
  serviceName: (id: string) => string; staffName: (id: string) => string; showStaff: boolean;
}) {
  const { t, lang } = useDash();
  return (
    <div className="stack">
      {days.map((d) => {
        const list = bookings.filter((b) => localToday(tz, new Date(b.startsAt)) === d);
        const revenue = list.filter((b) => b.status === 'confirmed' || b.status === 'completed').reduce((n, b) => n + b.priceCents, 0);
        return (
          <section key={d} className={`card agenda-day ${d === today ? 'is-today' : ''}`}>
            <button className="agenda-head" onClick={() => onPickDay(d)}>
              <strong>{d === today ? `${t.today} · ` : ''}{formatLocalDate(d, lang)}</strong>
              <span className="muted small">{list.filter((b) => b.status !== 'cancelled').length} {t.bookingsCount}{revenue ? ` · ${formatPrice(revenue, lang)}` : ''}</span>
            </button>
            {list.length > 0 && (
              <ul className="agenda-list">
                {list.map((b) => (
                  <li key={b.id}>
                    <button className={`agenda-item st-${b.status}`} onClick={() => onOpen(b)}>
                      <span className="agenda-time" dir="ltr">{formatTime(b.startsAt, tz, lang)}</span>
                      <span className="grow-text">
                        <strong>{b.customerName || <PhoneText phone={b.customerPhone} />}</strong>
                        <span className="muted small block">{serviceName(b.serviceId)}{showStaff ? ` · ${staffName(b.staffId)}` : ''}</span>
                      </span>
                      {b.status !== 'confirmed' && <StatusBadge status={b.status} t={t} />}
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </section>
        );
      })}
    </div>
  );
}

// ---------- one booking: contact, attended / no-show, reschedule, cancel ----------

function BookingSheet({ booking, onClose, onChanged }: { booking: DashBooking; onClose: () => void; onChanged: (b: DashBooking) => void }) {
  const { t, lang, info, api, services, staff, isOwner } = useDash();
  const tz = info.tenant.timezone;
  const [mode, setMode] = useState<'view' | 'reschedule' | 'cancel'>('view');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const service = services.find((s) => s.id === booking.serviceId);
  const started = Date.parse(booking.startsAt) <= Date.now();
  const base = `/tenants/${info.tenant.id}/bookings/${booking.id}`;

  async function run(path: string, body: unknown, done?: string) {
    setBusy(true);
    setError(null);
    try {
      const b = await api<DashBooking>(path, { method: 'POST', body });
      onChanged(b);
      setMode('view');
      setNotice(done ?? null);
    } catch (e) {
      setError(errorText(e, t, lang));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Sheet title={t.bookingDetails} onClose={onClose} t={t}>
      {mode === 'reschedule' ? (
        <Reschedule booking={booking} busy={busy} error={error} onCancel={() => { setMode('view'); setError(null); }}
          onPick={(startsAt, staffId) => run(`${base}/reschedule`, { startsAt, ...(staffId ? { staffId } : {}) }, t.rescheduleDone)} />
      ) : (
        <>
          <div className="detail-top">
            <div>
              <strong className="big">{booking.customerName || t.noName}</strong>
              <p className="muted"><PhoneText phone={booking.customerPhone} /></p>
            </div>
            <StatusBadge status={booking.status} t={t} />
          </div>
          <ContactLinks phone={booking.customerPhone} t={t} />
          <dl className="summary">
            <div><dt>{t.when}</dt><dd>{formatInstantDate(booking.startsAt, tz, lang)} · <bdi dir="ltr">{formatTime(booking.startsAt, tz, lang)}</bdi></dd></div>
            <div><dt>{t.service}</dt><dd>{service?.name ?? '—'}{service ? ` · ${formatDuration(service.durationMinutes, lang)}` : ''}</dd></div>
            <div><dt>{t.staff}</dt><dd>{staff.find((s) => s.id === booking.staffId)?.displayName ?? '—'}</dd></div>
            <div><dt>{t.price}</dt><dd>{formatPrice(booking.priceCents, lang)}</dd></div>
          </dl>
          <p className="muted small">{booking.source === 'online' ? t.sourceOnline : t.sourceBusiness}</p>

          {notice && <p className="ok" role="status">{notice}</p>}
          {error && <p className="error" role="alert">{error}</p>}

          {booking.status !== 'cancelled' && started && (
            <div className="mark">
              <span>{t.didTheyCome}</span>
              <div className="row start">
                <button className={`btn small-btn ${booking.status === 'completed' ? 'primary' : ''}`} disabled={busy}
                  onClick={() => run(`${base}/status`, { status: booking.status === 'completed' ? 'confirmed' : 'completed' })}>
                  ✓ {t.markCompleted}
                </button>
                <button className={`btn small-btn ${booking.status === 'no_show' ? 'danger' : ''}`} disabled={busy}
                  onClick={() => run(`${base}/status`, { status: booking.status === 'no_show' ? 'confirmed' : 'no_show' })}>
                  ✕ {t.markNoShow}
                </button>
              </div>
            </div>
          )}

          {booking.status === 'confirmed' && !started && (
            mode === 'cancel' ? (
              <div className="confirm-box">
                <p>{t.confirmCancel}</p>
                <div className="row start">
                  <button className="btn danger small-btn" disabled={busy} onClick={() => run(`${base}/cancel`, undefined, t.cancelDone)}>{t.cancelBooking}</button>
                  <button className="btn small-btn" onClick={() => setMode('view')}>{t.back}</button>
                </div>
              </div>
            ) : (
              <div className="row start">
                <button className="btn small-btn" onClick={() => { setNotice(null); setMode('reschedule'); }}>{t.reschedule}</button>
                <button className="btn ghost small-btn" onClick={() => { setNotice(null); setMode('cancel'); }}>{t.cancelBooking}</button>
              </div>
            )
          )}
        </>
      )}
    </Sheet>
  );
}

function Reschedule({ booking, busy, error, onCancel, onPick }: {
  booking: DashBooking; busy: boolean; error: string | null; onCancel: () => void; onPick: (startsAt: string, staffId?: string) => void;
}) {
  const { t, lang, info, staff, isOwner } = useDash();
  const tz = info.tenant.timezone;
  const today = localToday(tz);
  const current = localToday(tz, new Date(booking.startsAt));
  const [day, setDay] = useState(current < today ? today : current);
  const [staffId, setStaffId] = useState(booking.staffId);
  const [picked, setPicked] = useState<string | null>(null);
  const eligible = staff.filter((s) => s.active && s.serviceIds.includes(booking.serviceId));
  return (
    <div>
      <h3 className="sub">{t.rescheduleTitle}</h3>
      {isOwner && eligible.length > 1 && (
        <div className="chips">
          {eligible.map((s) => (
            <button key={s.id} className={`chip ${staffId === s.id ? 'on' : ''}`} onClick={() => { setStaffId(s.id); setPicked(null); }}>{s.displayName}</button>
          ))}
        </div>
      )}
      <DayStrip days={nextDates(today, 21)} value={day} onChange={(d) => { setDay(d); setPicked(null); }} lang={lang} t={t} />
      <h3 className="sub">{t.chooseTime}</h3>
      <SlotGrid slug={info.tenant.slug} serviceId={booking.serviceId} staffId={staffId} day={day} tz={tz} lang={lang} t={t}
        selected={picked} onPick={(s) => setPicked(s.startsAt)} />
      {error && <p className="error" role="alert">{error}</p>}
      <div className="row start sticky-actions">
        <button className="btn primary" disabled={!picked || busy} onClick={() => picked && onPick(picked, staffId !== booking.staffId ? staffId : undefined)}>
          {busy ? t.loading : t.save}
        </button>
        <button className="btn" onClick={onCancel}>{t.back}</button>
      </div>
    </div>
  );
}

// ---------- booking added by the shop (phone call, walk-in) ----------

function NewBookingSheet({ defaultDay, onClose, onCreated }: { defaultDay: string; onClose: () => void; onCreated: (b: DashBooking) => void }) {
  const { t, lang, info, api, services, staff } = useDash();
  const tz = info.tenant.timezone;
  const active = services.filter((s) => s.active);
  const [serviceId, setServiceId] = useState(active[0]?.id ?? '');
  const eligible = staff.filter((s) => s.active && s.serviceIds.includes(serviceId)
    && (info.role === 'owner' || s.id === info.staffId));
  const [staffId, setStaffId] = useState<string>(info.role === 'staff' ? info.staffId! : 'any');
  const [day, setDay] = useState(defaultDay);
  const [slot, setSlot] = useState<string | null>(null);
  const [phone, setPhone] = useState('');
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const today = localToday(tz);

  async function submit() {
    setError(null);
    if (!slot) return setError(t.pickTime);
    if (!isMoroccanMobile(phone)) return setError(t.phoneInvalid);
    setBusy(true);
    try {
      const b = await api<DashBooking>(`/tenants/${info.tenant.id}/bookings`, {
        method: 'POST',
        body: {
          serviceId, startsAt: slot, customerPhone: phone,
          ...(staffId !== 'any' ? { staffId } : {}), ...(name.trim() ? { customerName: name.trim() } : {}),
        },
      });
      onCreated(b);
    } catch (e) {
      setError(errorText(e, t, lang));
      if ((e as { code?: string }).code === 'SLOT_TAKEN') setSlot(null);
      setBusy(false);
    }
  }

  return (
    <Sheet title={t.newBooking} onClose={onClose} t={t}>
      <form onSubmit={(e) => { e.preventDefault(); void submit(); }}>
        <label className="field">
          <span>{t.chooseService}</span>
          <select value={serviceId} onChange={(e) => { setServiceId(e.target.value); setSlot(null); }}>
            {active.map((s) => <option key={s.id} value={s.id}>{s.name} · {formatDuration(s.durationMinutes, lang)} · {formatPrice(s.priceCents, lang)}</option>)}
          </select>
        </label>
        {info.role === 'owner' && eligible.length > 1 && (
          <div className="chips">
            {[{ id: 'any', displayName: t.anyStaff }, ...eligible].map((s) => (
              <button type="button" key={s.id} className={`chip ${staffId === s.id ? 'on' : ''}`} onClick={() => { setStaffId(s.id); setSlot(null); }}>{s.displayName}</button>
            ))}
          </div>
        )}
        <DayStrip days={nextDates(today, 21)} value={day} onChange={(d) => { setDay(d); setSlot(null); }} lang={lang} t={t} />
        <h3 className="sub">{t.chooseTime}</h3>
        {serviceId && (
          <SlotGrid slug={info.tenant.slug} serviceId={serviceId} staffId={staffId === 'any' ? undefined : staffId} day={day} tz={tz}
            lang={lang} t={t} selected={slot} onPick={(s) => setSlot(s.startsAt)} />
        )}
        <div className="two-col">
          <label className="field">
            <span>{t.customerPhone}</span>
            <input value={phone} onChange={(e) => setPhone(e.target.value)} type="tel" inputMode="tel" dir="ltr" placeholder="06 12 34 56 78" required />
          </label>
          <label className="field">
            <span>{t.customerName} <span className="muted small">{t.optional}</span></span>
            <input value={name} onChange={(e) => setName(e.target.value)} maxLength={120} />
          </label>
        </div>
        {error && <p className="error" role="alert">{error}</p>}
        <button className="btn primary wide" disabled={busy || !slot}>{busy ? t.loading : t.createBooking}</button>
      </form>
    </Sheet>
  );
}
