'use client';

import { useState } from 'react';
import type { DashService } from '@/lib/dashboard/types';
import { dhToCents, formatDuration, formatPrice } from '@/lib/format';
import { useDash } from '../shell';
import { Icon, errorText } from '../ui';

const DURATIONS = [10, 15, 20, 30, 40, 45, 60, 75, 90, 120, 150, 180, 240];

export default function ServicesPage() {
  const { t, lang, services, isOwner } = useDash();
  const [editing, setEditing] = useState<string | null>(null);
  if (!isOwner) return null;
  return (
    <div className="stack">
      <div className="page-head">
        <h1>{t.servicesTitle}</h1>
        <button className="btn primary small-btn" onClick={() => setEditing('new')}><Icon name="plus" size={18} /> {t.addService}</button>
      </div>
      <p className="muted">{t.servicesLead}</p>
      {editing === 'new' && <ServiceForm onDone={() => setEditing(null)} />}
      {!services.length && editing !== 'new' && <p className="card muted">{t.noServices}</p>}
      <ul className="list">
        {services.map((s) => (
          <li key={s.id}>
            {editing === s.id ? <ServiceForm service={s} onDone={() => setEditing(null)} /> : (
              <div className={`option static ${s.active ? '' : 'dim'}`}>
                <span className="grow-text">
                  <strong>{s.name}</strong>
                  <span className="muted small block">{formatDuration(s.durationMinutes, lang)}{!s.active && ` · ${t.hidden}`}</span>
                </span>
                <span className="price">{formatPrice(s.priceCents, lang)}</span>
                <button className="link" onClick={() => setEditing(s.id)}>{t.edit}</button>
              </div>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}

function ServiceForm({ service, onDone }: { service?: DashService; onDone: () => void }) {
  const { t, lang, info, api, reload } = useDash();
  const [name, setName] = useState(service?.name ?? '');
  const [duration, setDuration] = useState(service?.durationMinutes ?? 30);
  const [price, setPrice] = useState(service ? String(service.priceCents / 100) : '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const durations = DURATIONS.includes(duration) ? DURATIONS : [...DURATIONS, duration].sort((a, b) => a - b);

  async function save(extra: Partial<DashService> = {}) {
    const priceCents = dhToCents(price);
    if (priceCents === null) return setError(t.priceDh);
    setBusy(true);
    setError(null);
    try {
      const body = { name: name.trim(), durationMinutes: duration, priceCents, ...extra };
      if (service) await api(`/tenants/${info.tenant.id}/services/${service.id}`, { method: 'PATCH', body });
      else await api(`/tenants/${info.tenant.id}/services`, { method: 'POST', body });
      await reload();
      onDone();
    } catch (e) {
      setError(errorText(e, t, lang));
      setBusy(false);
    }
  }

  return (
    <form className="card" onSubmit={(e) => { e.preventDefault(); void save(); }}>
      <label className="field">
        <span>{t.serviceName}</span>
        <input value={name} onChange={(e) => setName(e.target.value)} placeholder={t.serviceNamePlaceholder} required maxLength={120} autoFocus />
      </label>
      <div className="two-col">
        <label className="field">
          <span>{t.duration}</span>
          <select value={duration} onChange={(e) => setDuration(Number(e.target.value))}>
            {durations.map((d) => <option key={d} value={d}>{formatDuration(d, lang)}</option>)}
          </select>
        </label>
        <label className="field">
          <span>{t.priceDh}</span>
          <input value={price} onChange={(e) => setPrice(e.target.value)} inputMode="decimal" dir="ltr" placeholder="50" required />
        </label>
      </div>
      {error && <p className="error" role="alert">{error}</p>}
      <div className="row start">
        <button className="btn primary" disabled={busy}>{busy ? t.loading : t.save}</button>
        <button type="button" className="btn" onClick={onDone}>{t.cancel}</button>
        {service && (
          <button type="button" className="link" disabled={busy} onClick={() => void save({ active: !service.active })}>
            {service.active ? t.hide : t.show}
          </button>
        )}
      </div>
    </form>
  );
}
