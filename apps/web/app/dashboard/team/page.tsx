'use client';

import { useCallback, useEffect, useState } from 'react';
import type { DashStaff, TimeOff, WorkingHours } from '@/lib/dashboard/types';
import { displayPhone, formatInstantDate, formatLocalDate, formatTime, localToday, minutesToHhmm, shiftDays, zonedToUtc } from '@/lib/format';
import { useDash } from '../shell';
import { Icon, errorText } from '../ui';

/** ISO weekdays in the order a Moroccan week reads: Monday first. */
const WEEKDAYS = [1, 2, 3, 4, 5, 6, 7];
/** 2026-12-14 is a Monday: its week gives the weekday names in the right language. */
const weekdayName = (wd: number, lang: 'ar' | 'fr') => formatLocalDate(shiftDays('2026-12-14', wd - 1), lang).split(' ')[0];

export default function TeamPage() {
  const { t, staff, isOwner, info } = useDash();
  const [adding, setAdding] = useState(false);
  const [tick, setTick] = useState(0);
  if (!isOwner) return null;
  const { maxActiveStaff } = info.plan.limits;
  const full = maxActiveStaff !== null && staff.filter((s) => s.active).length >= maxActiveStaff;
  return (
    <div className="stack">
      <div className="page-head">
        <h1>{t.teamTitle}</h1>
        <button className="btn primary small-btn" onClick={() => setAdding(true)} disabled={full}><Icon name="plus" size={18} /> {t.addStaff}</button>
      </div>
      <p className="muted">{t.teamLead}</p>
      {full && <p className="banner">{t.planStaffLimit}</p>}
      {adding && <StaffForm onDone={() => setAdding(false)} />}
      {[...staff].sort((a, b) => Number(b.id === info.staffId) - Number(a.id === info.staffId)).map((s) => <StaffCard key={s.id} member={s} onTimeOffChanged={() => setTick(tick + 1)} />)}
      <TimeOffSection key={tick} />
    </div>
  );
}

function StaffCard({ member, onTimeOffChanged }: { member: DashStaff; onTimeOffChanged: () => void }) {
  const { t, lang, services, info } = useDash();
  const [mode, setMode] = useState<'view' | 'edit' | 'hours' | 'off'>('view');
  const isMe = member.userId !== null && member.id === info.staffId;
  return (
    <section className={`card ${member.active ? '' : 'dim'}`}>
      <div className="staff-head">
        <span className="avatar sm" aria-hidden>{member.displayName.charAt(0)}</span>
        <span className="grow-text">
          <strong>{member.displayName}{isMe ? ` (${t.you})` : ''}</strong>
          <span className="muted small block">
            {member.phone ? <bdi dir="ltr">{displayPhone(member.phone)}</bdi> : null}
            {!member.active && ` · ${t.inactive}`}
          </span>
        </span>
        {mode === 'view' && <button className="link" onClick={() => setMode('edit')}>{t.edit}</button>}
      </div>
      {mode === 'edit' ? <StaffForm member={member} onDone={() => setMode('view')} /> : (
        <>
          <div className="chips">
            {services.filter((s) => member.serviceIds.includes(s.id)).map((s) => <span key={s.id} className="chip static">{s.name}</span>)}
          </div>
          {mode === 'hours' ? <HoursEditor member={member} onDone={() => setMode('view')} /> : mode === 'off' ? (
            <TimeOffForm member={member} onDone={(changed) => { setMode('view'); if (changed) onTimeOffChanged(); }} />
          ) : (
            <>
              <HoursSummary hours={member.workingHours} lang={lang} closed={t.closedDay} />
              <div className="row start">
                <button className="btn small-btn" onClick={() => setMode('hours')}>{t.editHours}</button>
                <button className="btn small-btn" onClick={() => setMode('off')}>{t.addTimeOff}</button>
              </div>
            </>
          )}
        </>
      )}
    </section>
  );
}

function HoursSummary({ hours, lang, closed }: { hours: WorkingHours[]; lang: 'ar' | 'fr'; closed: string }) {
  return (
    <dl className="hours">
      {WEEKDAYS.map((wd) => {
        const day = hours.filter((h) => h.weekday === wd);
        return (
          <div key={wd}>
            <dt>{weekdayName(wd, lang)}</dt>
            <dd dir="ltr" className={day.length ? '' : 'muted'}>{day.length ? day.map((h) => `${h.start}–${h.end}`).join('  ·  ') : closed}</dd>
          </div>
        );
      })}
    </dl>
  );
}

function StaffForm({ member, onDone }: { member?: DashStaff; onDone: () => void }) {
  const { t, lang, info, api, reload, services } = useDash();
  const [name, setName] = useState(member?.displayName ?? '');
  const [phone, setPhone] = useState(member?.phone ? displayPhone(member.phone) : '');
  const [serviceIds, setServiceIds] = useState<string[]>(member?.serviceIds ?? services.filter((s) => s.active).map((s) => s.id));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const isOwnerRow = member?.id === info.staffId;

  async function save(extra: { active?: boolean } = {}) {
    setBusy(true);
    setError(null);
    try {
      const body = { displayName: name.trim(), serviceIds, ...(isOwnerRow ? {} : { phone: phone.trim() }), ...extra };
      if (member) await api(`/tenants/${info.tenant.id}/staff/${member.id}`, { method: 'PATCH', body });
      else await api(`/tenants/${info.tenant.id}/staff`, { method: 'POST', body });
      await reload();
      onDone();
    } catch (e) {
      setError(errorText(e, t, lang));
      setBusy(false);
    }
  }

  return (
    <form className={member ? '' : 'card'} onSubmit={(e) => { e.preventDefault(); void save(); }}>
      <label className="field">
        <span>{t.staffName}</span>
        <input value={name} onChange={(e) => setName(e.target.value)} required maxLength={120} autoFocus />
      </label>
      {!isOwnerRow && (
        <label className="field">
          <span>{t.staffPhone} <span className="muted small">{t.optional}</span></span>
          <input value={phone} onChange={(e) => setPhone(e.target.value)} type="tel" inputMode="tel" dir="ltr" placeholder="06 12 34 56 78" />
          <span className="muted small">{t.staffPhoneHint}</span>
        </label>
      )}
      <fieldset className="field checks">
        <legend>{t.staffServices}</legend>
        {services.map((s) => (
          <label key={s.id} className="check-row">
            <input type="checkbox" checked={serviceIds.includes(s.id)}
              onChange={(e) => setServiceIds(e.target.checked ? [...serviceIds, s.id] : serviceIds.filter((x) => x !== s.id))} />
            {s.name}
          </label>
        ))}
      </fieldset>
      {error && <p className="error" role="alert">{error}</p>}
      <div className="row start">
        <button className="btn primary" disabled={busy}>{busy ? t.loading : t.save}</button>
        <button type="button" className="btn" onClick={onDone}>{t.cancel}</button>
        {member && !isOwnerRow && (
          <button type="button" className="link" disabled={busy} onClick={() => void save({ active: !member.active })}>
            {member.active ? t.deactivate : t.activate}
          </button>
        )}
      </div>
    </form>
  );
}

type DayRanges = { start: string; end: string }[];

/** 24-hour times every 15 minutes (a native time input shows AM/PM on some phones). */
const TIMES = Array.from({ length: 24 * 4 }, (_, i) => minutesToHhmm(i * 15)).concat('23:59');
function TimeSelect({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const options = TIMES.includes(value) ? TIMES : [...TIMES, value].sort();
  return <select value={value} onChange={(e) => onChange(e.target.value)}>{options.map((o) => <option key={o} value={o}>{o}</option>)}</select>;
}

function HoursEditor({ member, onDone }: { member: DashStaff; onDone: () => void }) {
  const { t, lang, info, api, reload } = useDash();
  const [week, setWeek] = useState<Record<number, DayRanges>>(() =>
    Object.fromEntries(WEEKDAYS.map((wd) => [wd, member.workingHours.filter((h) => h.weekday === wd).map(({ start, end }) => ({ start, end }))])));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const setDay = (wd: number, ranges: DayRanges) => setWeek({ ...week, [wd]: ranges });

  async function save() {
    const entries = WEEKDAYS.flatMap((wd) => week[wd].map((r) => ({ weekday: wd, ...r })));
    setBusy(true);
    setError(null);
    try {
      await api(`/tenants/${info.tenant.id}/staff/${member.id}/working-hours`, { method: 'PUT', body: { entries } });
      await reload();
      onDone();
    } catch (e) {
      setError(errorText(e, t, lang));
      setBusy(false);
    }
  }

  return (
    <div className="hours-editor">
      {WEEKDAYS.map((wd) => {
        const ranges = week[wd];
        return (
          <div key={wd} className="hours-row">
            <label className="check-row day-toggle">
              <input type="checkbox" checked={ranges.length > 0}
                onChange={(e) => setDay(wd, e.target.checked ? [{ start: '09:00', end: '19:00' }] : [])} />
              <strong>{weekdayName(wd, lang)}</strong>
            </label>
            {ranges.length === 0 ? <span className="muted">{t.closedDay}</span> : (
              <div className="ranges">
                {ranges.map((r, i) => (
                  <div key={i} className="range" dir="ltr">
                    <TimeSelect value={r.start} onChange={(v) => setDay(wd, ranges.map((x, j) => (j === i ? { ...x, start: v } : x)))} />
                    <span>–</span>
                    <TimeSelect value={r.end} onChange={(v) => setDay(wd, ranges.map((x, j) => (j === i ? { ...x, end: v } : x)))} />
                    {i > 0 && <button type="button" className="icon-btn" aria-label={t.removeBreak} onClick={() => setDay(wd, ranges.filter((_, j) => j !== i))}><Icon name="close" size={16} /></button>}
                  </div>
                ))}
                {ranges.length < 2 && (
                  <button type="button" className="link small" onClick={() => setDay(wd, [
                    { start: ranges[0].start, end: '13:00' }, { start: '14:00', end: ranges[0].end > '14:00' ? ranges[0].end : '19:00' },
                  ])}>{t.addBreak}</button>
                )}
              </div>
            )}
          </div>
        );
      })}
      <button type="button" className="link small" onClick={() => setWeek(Object.fromEntries(WEEKDAYS.map((wd) => [wd, wd === 7 ? week[7] : week[1].map((r) => ({ ...r }))])))}>
        {t.copyToAll}
      </button>
      {error && <p className="error" role="alert">{error}</p>}
      <div className="row start">
        <button className="btn primary" disabled={busy} onClick={() => void save()}>{busy ? t.loading : t.save}</button>
        <button className="btn" onClick={onDone}>{t.cancel}</button>
      </div>
    </div>
  );
}

/** Whole days off, from one local date to another (both included). */
function TimeOffForm({ member, onDone }: { member: DashStaff; onDone: (changed: boolean) => void }) {
  const { t, lang, info, api } = useDash();
  const tz = info.tenant.timezone;
  const today = localToday(tz);
  const [from, setFrom] = useState(today);
  const [to, setTo] = useState(today);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function save() {
    setBusy(true);
    setError(null);
    try {
      await api(`/tenants/${info.tenant.id}/staff/${member.id}/time-off`, {
        method: 'POST',
        body: {
          startsAt: zonedToUtc(from, '00:00', tz).toISOString(),
          endsAt: zonedToUtc(shiftDays(to < from ? from : to, 1), '00:00', tz).toISOString(),
          ...(reason.trim() ? { reason: reason.trim() } : {}),
        },
      });
      onDone(true);
    } catch (e) {
      setError(errorText(e, t, lang));
      setBusy(false);
    }
  }

  return (
    <form onSubmit={(e) => { e.preventDefault(); void save(); }}>
      <div className="two-col">
        <label className="field"><span>{t.fromDate}</span><input type="date" value={from} min={today} onChange={(e) => setFrom(e.target.value)} required /></label>
        <label className="field"><span>{t.toDate}</span><input type="date" value={to} min={from} onChange={(e) => setTo(e.target.value)} required /></label>
      </div>
      <label className="field"><span>{t.reason} <span className="muted small">{t.optional}</span></span>
        <input value={reason} onChange={(e) => setReason(e.target.value)} maxLength={200} /></label>
      {error && <p className="error" role="alert">{error}</p>}
      <div className="row start">
        <button className="btn primary" disabled={busy}>{busy ? t.loading : t.save}</button>
        <button type="button" className="btn" onClick={() => onDone(false)}>{t.cancel}</button>
      </div>
    </form>
  );
}

function TimeOffSection() {
  const { t, lang, info, api, staff } = useDash();
  const tz = info.tenant.timezone;
  const [list, setList] = useState<TimeOff[] | null>(null);
  const load = useCallback(() => { api<TimeOff[]>(`/tenants/${info.tenant.id}/time-off`).then(setList).catch(() => setList([])); }, [api, info.tenant.id]);
  useEffect(load, [load]);

  /** Whole days are shown as dates; partial days with their hours. */
  const label = (o: TimeOff) => {
    const lastInstant = new Date(Date.parse(o.endsAt) - 1).toISOString();
    const wholeDays = formatTime(o.startsAt, tz, lang) === '00:00' && formatTime(o.endsAt, tz, lang) === '00:00';
    if (wholeDays) {
      const a = formatInstantDate(o.startsAt, tz, lang), b = formatInstantDate(lastInstant, tz, lang);
      return a === b ? a : `${a} – ${b}`;
    }
    return `${formatInstantDate(o.startsAt, tz, lang)} ${formatTime(o.startsAt, tz, lang)} – ${formatInstantDate(o.endsAt, tz, lang)} ${formatTime(o.endsAt, tz, lang)}`;
  };

  return (
    <section className="card">
      <h2>{t.timeOff}</h2>
      <p className="muted small">{t.timeOffLead}</p>
      {!list && <p className="muted">{t.loading}</p>}
      {list && !list.length && <p className="muted">{t.noTimeOff}</p>}
      <ul className="agenda-list">
        {list?.map((o) => (
          <li key={o.id} className="agenda-item static">
            <span className="grow-text">
              <strong>{staff.find((s) => s.id === o.staffId)?.displayName}</strong>
              <span className="muted small block">{label(o)}{o.reason ? ` · ${o.reason}` : ''}</span>
            </span>
            <button className="link danger-text" onClick={() => api(`/tenants/${info.tenant.id}/time-off/${o.id}`, { method: 'DELETE' }).then(load).catch(load)}>
              {t.delete}
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
