'use client';

import { useEffect, useState } from 'react';
import { whatsappLink } from '@/lib/format';
import { useDash } from '../shell';
import { Icon, Meter, errorText } from '../ui';

export default function ShopPage() {
  const { t, lang, info, isOwner, api, reload, logout, switchShop, setLang } = useDash();
  const [origin, setOrigin] = useState('');
  const [copied, setCopied] = useState(false);
  const [name, setName] = useState(info.tenant.name);
  const [renaming, setRenaming] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => setOrigin(window.location.origin), []);

  const link = `${origin}/${info.tenant.slug}`;
  const { limits, usage, plan } = info.plan;
  const planName = plan === 'team' ? t.planTeam : plan === 'pro' ? t.planPro : t.planFree;

  async function copy() {
    try {
      await navigator.clipboard.writeText(link);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch { /* clipboard blocked (http on a phone): the link stays selectable */ }
  }

  async function rename() {
    setError(null);
    try {
      await api(`/tenants/${info.tenant.id}`, { method: 'PATCH', body: { name: name.trim() } });
      await reload();
      setRenaming(false);
    } catch (e) {
      setError(errorText(e, t, lang));
    }
  }

  return (
    <div className="stack">
      <div className="page-head"><h1>{info.tenant.name}</h1></div>

      <section className="card">
        <h2>{t.yourLink}</h2>
        <p className="linkbox" dir="ltr">{link}</p>
        <div className="row start">
          <button className="btn small-btn" onClick={() => void copy()}>{copied ? t.copied : t.copy}</button>
          <a className="btn small-btn" href={`/${info.tenant.slug}`} target="_blank" rel="noreferrer"><Icon name="external" size={18} /> {t.open}</a>
          <a className="btn small-btn primary" href={whatsappLink('', `${t.shareText} ${link}`)} target="_blank" rel="noreferrer">
            <Icon name="chat" size={18} /> {t.shareWhatsapp}
          </a>
        </div>
      </section>

      {isOwner && (
        <section className="card">
          <h2>{t.plan}: {planName}</h2>
          <Meter label={t.usageStaff} value={usage.activeStaff} max={limits.maxActiveStaff} unlimited={t.unlimited} />
          <Meter label={t.usageBookings} value={usage.bookingsThisMonth} max={limits.maxBookingsPerMonth} unlimited={t.unlimited} alarm />
          {plan === 'free' && <p className="muted small">{t.upgradeSoon}</p>}
        </section>
      )}

      {isOwner && (
        <section className="card">
          <h2>{t.shopName}</h2>
          {renaming ? (
            <form onSubmit={(e) => { e.preventDefault(); void rename(); }}>
              <label className="field"><input value={name} onChange={(e) => setName(e.target.value)} required maxLength={120} autoFocus /></label>
              {error && <p className="error" role="alert">{error}</p>}
              <div className="row start">
                <button className="btn primary small-btn">{t.save}</button>
                <button type="button" className="btn small-btn" onClick={() => { setRenaming(false); setName(info.tenant.name); }}>{t.cancel}</button>
              </div>
            </form>
          ) : (
            <div className="row start"><span className="grow-text">{info.tenant.name}</span><button className="link" onClick={() => setRenaming(true)}>{t.rename}</button></div>
          )}
        </section>
      )}

      <section className="card">
        <h2>{t.language}</h2>
        <div className="seg">
          <button className={lang === 'ar' ? 'on' : ''} onClick={() => setLang('ar')}>العربية</button>
          <button className={lang === 'fr' ? 'on' : ''} onClick={() => setLang('fr')}>Français</button>
        </div>
      </section>

      <div className="row start">
        {switchShop && <button className="btn" onClick={switchShop}>{t.switchShop}</button>}
        <button className="btn ghost" onClick={logout}>{t.logout}</button>
      </div>
    </div>
  );
}
