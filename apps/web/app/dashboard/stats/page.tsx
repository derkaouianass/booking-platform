'use client';

import { useEffect, useState } from 'react';
import type { Stats } from '@/lib/dashboard/types';
import { formatLocalDate, formatPrice, localToday, shiftDays, startOfWeek } from '@/lib/format';
import { useDash } from '../shell';
import { errorText } from '../ui';

type Range = 'week' | 'month' | 'last30' | 'lastMonth';

/** Local date range (both ends included) of a preset, in the shop's timezone. */
function rangeOf(r: Range, today: string): [string, string] {
  const monthStart = `${today.slice(0, 8)}01`;
  if (r === 'week') return [startOfWeek(today), shiftDays(startOfWeek(today), 6)];
  if (r === 'last30') return [shiftDays(today, -29), today];
  if (r === 'lastMonth') {
    const lastDay = shiftDays(monthStart, -1);
    return [`${lastDay.slice(0, 8)}01`, lastDay];
  }
  const nextMonth = shiftDays(monthStart, 32);
  return [monthStart, shiftDays(`${nextMonth.slice(0, 8)}01`, -1)];
}

export default function StatsPage() {
  const { t, lang, info, api, isOwner, services, staff } = useDash();
  const today = localToday(info.tenant.timezone);
  const [range, setRange] = useState<Range>('month');
  const [stats, setStats] = useState<Stats | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [from, to] = rangeOf(range, today);

  useEffect(() => {
    if (!isOwner) return;
    let alive = true;
    setStats(null);
    api<Stats>(`/tenants/${info.tenant.id}/stats?from=${from}&to=${to}`)
      .then((s) => { if (alive) setStats(s); })
      .catch((e) => { if (alive) setError(errorText(e, t, lang)); });
    return () => { alive = false; };
  }, [api, info.tenant.id, from, to, isOwner, t, lang]);

  if (!isOwner) return null;
  const pct = (x: number | null) => (x === null ? '—' : `${Math.round(x * 100)}%`);
  const presets: [Range, string][] = [['week', t.thisWeek], ['month', t.thisMonth], ['last30', t.last30], ['lastMonth', t.lastMonth]];

  return (
    <div className="stack">
      <div className="page-head"><h1>{t.statsTitle}</h1></div>
      <div className="chips" role="group">
        {presets.map(([r, label]) => (
          <button key={r} className={`chip ${range === r ? 'on' : ''}`} onClick={() => setRange(r)}>{label}</button>
        ))}
      </div>
      <p className="muted small">{formatLocalDate(from, lang)} – {formatLocalDate(to, lang)}</p>
      {error && <p className="error" role="alert">{error}</p>}
      {!stats && !error && <p className="muted">{t.loading}</p>}
      {stats && (
        <>
          <div className="tiles">
            <Tile label={t.statBookings} value={String(stats.bookings)} />
            <Tile label={t.statRevenue} value={formatPrice(stats.revenueCents, lang)} hint={t.statRevenueHint} />
            <Tile label={t.statNoShow} value={pct(stats.noShowRate)} hint={t.statNoShowHint} />
            <Tile label={t.statNewCustomers} value={String(stats.newCustomers)} />
          </div>
          <dl className="summary card">
            <div><dt>{t.statUpcoming}</dt><dd>{stats.upcoming}</dd></div>
            <div><dt>{t.statCancelled}</dt><dd>{stats.cancelled}</dd></div>
            <div><dt>{t.statUnmarked}</dt><dd>{stats.unmarked}</dd></div>
            <div><dt>{t.statOnline}</dt><dd>{stats.online}</dd></div>
            <div><dt>{t.statByBusiness}</dt><dd>{stats.byBusiness}</dd></div>
          </dl>

          <section className="card">
            <h2>{t.perDay}</h2>
            {stats.bookings === 0 ? <p className="muted">{t.noData}</p> : <DayBars stats={stats} today={today} />}
          </section>

          {stats.byService.length > 0 && (
            <section className="card">
              <h2>{t.topServices}</h2>
              <Bars rows={stats.byService.map((r) => ({ key: r.serviceId, label: services.find((s) => s.id === r.serviceId)?.name ?? '—', value: r.bookings, extra: formatPrice(r.revenueCents, lang) }))} />
            </section>
          )}
          {stats.byStaff.length > 1 && (
            <section className="card">
              <h2>{t.byStaff}</h2>
              <Bars rows={stats.byStaff.map((r) => ({ key: r.staffId, label: staff.find((s) => s.id === r.staffId)?.displayName ?? '—', value: r.bookings, extra: formatPrice(r.revenueCents, lang) }))} />
            </section>
          )}
        </>
      )}
    </div>
  );
}

function Tile({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="tile" title={hint}>
      <span className="muted small">{label}</span>
      <strong>{value}</strong>
      {hint && <span className="muted tiny">{hint}</span>}
    </div>
  );
}

/** Bookings per day: one thin bar per day, hover/tap shows the exact numbers. */
function DayBars({ stats, today }: { stats: Stats; today: string }) {
  const { t, lang } = useDash();
  const [active, setActive] = useState<number | null>(null);
  const max = Math.max(1, ...stats.byDay.map((d) => d.bookings));
  const shown = active !== null ? stats.byDay[active] : null;
  return (
    <div>
      <p className="bar-readout small" aria-live="polite">
        {shown ? <><strong>{formatLocalDate(shown.date, lang)}</strong> · {shown.bookings} {t.bookingsCount} · {formatPrice(shown.revenueCents, lang)}</> : <span className="muted">&nbsp;</span>}
      </p>
      <div className="daybars" dir="ltr" role="img" aria-label={t.perDay} onMouseLeave={() => setActive(null)}>
        {stats.byDay.map((d, i) => (
          <button key={d.date} className={`daybar ${d.date === today ? 'today' : ''} ${active === i ? 'on' : ''}`}
            onMouseEnter={() => setActive(i)} onFocus={() => setActive(i)} onClick={() => setActive(i)}
            aria-label={`${d.date}: ${d.bookings}`}>
            <span style={{ height: `${(d.bookings / max) * 100}%` }} />
          </button>
        ))}
      </div>
      <div className="daybars-axis small muted" dir="ltr">
        <span>{formatLocalDate(stats.byDay[0].date, lang).split(' ').slice(1).join(' ')}</span>
        <span>{formatLocalDate(stats.byDay[stats.byDay.length - 1].date, lang).split(' ').slice(1).join(' ')}</span>
      </div>
    </div>
  );
}

function Bars({ rows }: { rows: { key: string; label: string; value: number; extra: string }[] }) {
  const max = Math.max(1, ...rows.map((r) => r.value));
  return (
    <ul className="hbars">
      {rows.map((r) => (
        <li key={r.key}>
          <div className="hbar-head"><span>{r.label}</span><span className="muted small">{r.value} · {r.extra}</span></div>
          <div className="hbar-track"><div className="hbar-fill" style={{ width: `${(r.value / max) * 100}%` }} /></div>
        </li>
      ))}
    </ul>
  );
}
