'use client';

import { useEffect, useState } from 'react';
import type { Customer, DashBooking } from '@/lib/dashboard/types';
import { formatInstantDate, formatPrice, formatTime } from '@/lib/format';
import { useDash } from '../shell';
import { ContactLinks, PhoneText, Sheet, StatusBadge, errorText } from '../ui';

export default function CustomersPage() {
  const { t, lang, info, api, isOwner } = useDash();
  const tz = info.tenant.timezone;
  const [q, setQ] = useState('');
  const [list, setList] = useState<Customer[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState<Customer | null>(null);

  useEffect(() => {
    if (!isOwner) return;
    let alive = true;
    const timer = setTimeout(() => {
      api<Customer[]>(`/tenants/${info.tenant.id}/customers?q=${encodeURIComponent(q)}`)
        .then((c) => { if (alive) { setList(c); setError(null); } })
        .catch((e) => { if (alive) setError(errorText(e, t, lang)); });
    }, q ? 250 : 0);
    return () => { alive = false; clearTimeout(timer); };
  }, [q, api, info.tenant.id, isOwner, t, lang]);

  if (!isOwner) return null;
  return (
    <div className="stack">
      <div className="page-head">
        <h1>{t.navCustomers}</h1>
        {list && <span className="muted small">{list.length} {t.customersCount}</span>}
      </div>
      <input className="search" type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder={t.searchCustomers} />
      {error && <p className="error" role="alert">{error}</p>}
      {!list && !error && <p className="muted">{t.loading}</p>}
      {list && !list.length && <p className="muted">{t.noCustomers}</p>}
      <ul className="list">
        {list?.map((c) => (
          <li key={c.phone}>
            <button className="option customer" onClick={() => setOpen(c)}>
              <span className="avatar sm" aria-hidden>{(c.name ?? '#').trim().charAt(0)}</span>
              <span className="grow-text">
                <strong>{c.name || <PhoneText phone={c.phone} />}</strong>
                <span className="muted small block">
                  {c.name && <><PhoneText phone={c.phone} /> · </>}
                  {c.bookings} {t.visits}{c.noShows ? ` · ${c.noShows} ${t.noShows}` : ''}
                </span>
                {(c.nextBookingAt || c.lastVisitAt) && (
                  <span className="muted small block">
                    {c.nextBookingAt
                      ? `${t.nextBooking}: ${formatInstantDate(c.nextBookingAt, tz, lang)}`
                      : `${t.lastVisit}: ${formatInstantDate(c.lastVisitAt!, tz, lang)}`}
                  </span>
                )}
              </span>
              {c.noShows > 0 && <span className="badge st-no_show">{c.noShows}✕</span>}
            </button>
          </li>
        ))}
      </ul>
      {open && <CustomerSheet customer={open} onClose={() => setOpen(null)} />}
    </div>
  );
}

function CustomerSheet({ customer, onClose }: { customer: Customer; onClose: () => void }) {
  const { t, lang, info, api, services } = useDash();
  const tz = info.tenant.timezone;
  const [history, setHistory] = useState<DashBooking[] | null>(null);
  useEffect(() => {
    api<DashBooking[]>(`/tenants/${info.tenant.id}/customers/${encodeURIComponent(customer.phone)}/bookings`).then(setHistory).catch(() => setHistory([]));
  }, [api, info.tenant.id, customer.phone]);
  return (
    <Sheet title={customer.name || t.noName} onClose={onClose} t={t}>
      <p className="muted"><PhoneText phone={customer.phone} /></p>
      <ContactLinks phone={customer.phone} t={t} />
      <div className="tiles small-tiles">
        <div className="tile"><span className="muted small">{t.visits}</span><strong>{customer.bookings}</strong></div>
        <div className="tile"><span className="muted small">{t.noShows}</span><strong>{customer.noShows}</strong></div>
        <div className="tile"><span className="muted small">{t.spent}</span><strong>{formatPrice(customer.spentCents, lang)}</strong></div>
      </div>
      <h3 className="sub">{t.history}</h3>
      {!history && <p className="muted">{t.loading}</p>}
      <ul className="agenda-list">
        {history?.map((b) => (
          <li key={b.id} className={`agenda-item static st-${b.status}`}>
            <span className="grow-text">
              <strong>{formatInstantDate(b.startsAt, tz, lang)} · <bdi dir="ltr">{formatTime(b.startsAt, tz, lang)}</bdi></strong>
              <span className="muted small block">{services.find((s) => s.id === b.serviceId)?.name ?? '—'} · {formatPrice(b.priceCents, lang)}</span>
            </span>
            <StatusBadge status={b.status} t={t} />
          </li>
        ))}
      </ul>
    </Sheet>
  );
}
