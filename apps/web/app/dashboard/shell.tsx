'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { ApiError, apiCall } from '@/lib/api';
import { dashDictionaries, type DashDict } from '@/lib/dashboard/i18n';
import type { DashService, DashStaff, Me, TenantInfo } from '@/lib/dashboard/types';
import { isMoroccanMobile } from '@/lib/format';
import { BRAND_NAME, type Lang } from '@/lib/i18n';
import { Icon, errorText } from './ui';

/** Saved in the browser: the session token (30 days), the language and the last opened shop. */
const KEY = { token: 'mawid.dash.token', lang: 'mawid.dash.lang', tenant: 'mawid.dash.tenant' };

interface Dash {
  t: DashDict;
  lang: Lang;
  info: TenantInfo;
  isOwner: boolean;
  services: DashService[];
  staff: DashStaff[];
  /** API call with the session token; logs out on an expired session. */
  api: <T>(path: string, init?: { method?: string; body?: unknown }) => Promise<T>;
  /** Reloads shop info, services and staff (after a change on the services or team pages). */
  reload: () => Promise<void>;
  setLang: (l: Lang) => void;
  logout: () => void;
  switchShop: (() => void) | null;
}

const DashContext = createContext<Dash | null>(null);
export function useDash(): Dash {
  const ctx = useContext(DashContext);
  if (!ctx) throw new Error('useDash outside the dashboard');
  return ctx;
}

type Phase = 'boot' | 'login' | 'pick' | 'signup' | 'ready' | 'error';

export default function DashboardShell({ children }: { children: React.ReactNode }) {
  const [lang, setLangState] = useState<Lang>('ar');
  const [token, setToken] = useState<string | null>(null);
  const [phase, setPhase] = useState<Phase>('boot');
  const [me, setMe] = useState<Me | null>(null);
  const [info, setInfo] = useState<TenantInfo | null>(null);
  const [services, setServices] = useState<DashService[]>([]);
  const [staff, setStaff] = useState<DashStaff[]>([]);
  const [bootError, setBootError] = useState<string | null>(null);
  const t = dashDictionaries[lang];

  const logout = useCallback(() => {
    localStorage.removeItem(KEY.token);
    setToken(null);
    setMe(null);
    setInfo(null);
    setPhase('login');
  }, []);

  const api = useCallback(async <T,>(path: string, init: { method?: string; body?: unknown } = {}, tok = token) => {
    try {
      return await apiCall<T>(path, { ...init, token: tok ?? undefined });
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) logout();
      throw e;
    }
  }, [token, logout]);

  const openShop = useCallback(async (tenantId: string, tok: string) => {
    const [i, sv, st] = await Promise.all([
      apiCall<TenantInfo>(`/tenants/${tenantId}`, { token: tok }),
      apiCall<DashService[]>(`/tenants/${tenantId}/services`, { token: tok }),
      apiCall<DashStaff[]>(`/tenants/${tenantId}/staff`, { token: tok }),
    ]);
    localStorage.setItem(KEY.tenant, tenantId);
    setInfo(i);
    setServices(sv);
    setStaff(st);
    setPhase('ready');
  }, []);

  /** After login (or on page load with a saved session): which shop to open. */
  const start = useCallback(async (tok: string): Promise<void> => {
    setBootError(null);
    try {
      const m = await apiCall<Me>('/me', { token: tok });
      setMe(m);
      if (!m.shops.length) return setPhase('signup');
      const saved = localStorage.getItem(KEY.tenant);
      const shop = m.shops.find((s) => s.tenant.id === saved) ?? (m.shops.length === 1 ? m.shops[0] : null);
      if (!shop) return setPhase('pick');
      await openShop(shop.tenant.id, tok);
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) return logout();
      // 403: no access to that shop any more (e.g. removed from the team). Forget it; the user can log out.
      if (e instanceof ApiError && e.status === 403) localStorage.removeItem(KEY.tenant);
      setBootError(errorText(e, dashDictionaries[lang], lang));
      setPhase('error');
    }
  }, [openShop, logout, lang]);

  useEffect(() => {
    const savedLang = localStorage.getItem(KEY.lang);
    if (savedLang === 'fr') setLangState('fr');
    const saved = localStorage.getItem(KEY.token);
    if (saved) {
      setToken(saved);
      void start(saved);
    } else {
      setPhase('login');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const setLang = useCallback((l: Lang) => {
    localStorage.setItem(KEY.lang, l);
    setLangState(l);
  }, []);

  const reload = useCallback(async () => {
    if (info && token) await openShop(info.tenant.id, token);
  }, [info, token, openShop]);

  const ctx = useMemo<Dash | null>(() => info && {
    t, lang, info, isOwner: info.role === 'owner', services, staff,
    api: (path, init) => api(path, init), reload, setLang, logout,
    switchShop: me && me.shops.length > 1 ? () => { localStorage.removeItem(KEY.tenant); setPhase('pick'); } : null,
  }, [t, lang, info, services, staff, api, reload, setLang, logout, me]);

  const langToggle = (
    <button className="chip" onClick={() => setLang(lang === 'ar' ? 'fr' : 'ar')}>{t.otherLang}</button>
  );

  if (phase === 'boot') {
    return <main className="dash" dir={t.dir} lang={lang}><p className="muted center-text">{t.loading}</p></main>;
  }

  if (phase === 'error') {
    return (
      <main className="dash narrow" dir={t.dir} lang={lang}>
        <section className="card center">
          <p className="error">{bootError}</p>
          <button className="btn primary" onClick={() => token && start(token)}>{t.retry}</button>
          <button className="link" onClick={logout}>{t.logout}</button>
        </section>
      </main>
    );
  }

  if (phase === 'login') {
    return (
      <main className="dash narrow" dir={t.dir} lang={lang}>
        <header className="auth-head"><strong className="brand">{BRAND_NAME}</strong>{langToggle}</header>
        <Login t={t} lang={lang} onLoggedIn={(tok) => {
          localStorage.setItem(KEY.token, tok);
          setToken(tok);
          setPhase('boot');
          void start(tok);
        }} />
      </main>
    );
  }

  if (phase === 'signup' || phase === 'pick') {
    return (
      <main className="dash narrow" dir={t.dir} lang={lang}>
        <header className="auth-head"><strong className="brand">{BRAND_NAME}</strong>{langToggle}</header>
        {phase === 'pick' && me ? (
          <section className="card">
            <h2>{t.switchShop}</h2>
            <ul className="list">
              {me.shops.map((s) => (
                <li key={s.tenant.id}>
                  <button className="option" onClick={() => token && openShop(s.tenant.id, token)}>
                    <strong>{s.tenant.name}</strong>
                    <span className="muted small">{s.role === 'owner' ? t.roleOwner : t.roleStaff}</span>
                  </button>
                </li>
              ))}
            </ul>
          </section>
        ) : (
          <Signup t={t} lang={lang} token={token!} onCreated={(id) => token && openShop(id, token)} />
        )}
        <button className="link center-text" onClick={logout}>{t.logout}</button>
      </main>
    );
  }

  return (
    <DashContext.Provider value={ctx}>
      <main className="dash" dir={t.dir} lang={lang}>
        <TopBar />
        <div className="dash-body">{children}</div>
        <BottomNav />
      </main>
    </DashContext.Provider>
  );
}

function TopBar() {
  const { t, info, setLang, lang } = useDash();
  return (
    <header className="topbar">
      <Link href="/dashboard/shop" className="topbar-shop">
        <span className="avatar sm" aria-hidden>{info.tenant.name.trim().charAt(0)}</span>
        <span>
          <strong className="block">{info.tenant.name}</strong>
          <span className="muted small">{info.role === 'owner' ? t.roleOwner : t.roleStaff}</span>
        </span>
      </Link>
      <a className="chip" href={`/${info.tenant.slug}${lang === 'fr' ? '?lang=fr' : ''}`} target="_blank" rel="noreferrer">
        <Icon name="external" /> {t.bookingPage}
      </a>
      <button className="chip" onClick={() => setLang(lang === 'ar' ? 'fr' : 'ar')}>{t.otherLang}</button>
    </header>
  );
}

function BottomNav() {
  const { t, isOwner } = useDash();
  const path = usePathname();
  const items = [
    { href: '/dashboard', label: t.navCalendar, icon: 'calendar' as const },
    ...(isOwner ? [
      { href: '/dashboard/customers', label: t.navCustomers, icon: 'users' as const },
      { href: '/dashboard/stats', label: t.navStats, icon: 'chart' as const },
      { href: '/dashboard/services', label: t.navServices, icon: 'scissors' as const },
      { href: '/dashboard/team', label: t.navTeam, icon: 'clock' as const },
    ] : []),
    { href: '/dashboard/shop', label: t.navShop, icon: 'shop' as const },
  ];
  return (
    <nav className="bottomnav" aria-label={t.appTitle}>
      {items.map((it) => {
        const active = it.href === '/dashboard' ? path === '/dashboard' : path.startsWith(it.href);
        return (
          <Link key={it.href} href={it.href} className={active ? 'active' : ''} aria-current={active ? 'page' : undefined}>
            <Icon name={it.icon} />
            <span>{it.label}</span>
          </Link>
        );
      })}
    </nav>
  );
}

// ---------- login (phone + OTP) ----------

function Login({ t, lang, onLoggedIn }: { t: DashDict; lang: Lang; onLoggedIn: (token: string) => void }) {
  const [step, setStep] = useState<'phone' | 'code'>('phone');
  const [phone, setPhone] = useState('');
  const [code, setCode] = useState('');
  const [devCode, setDevCode] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function send() {
    setError(null);
    if (!isMoroccanMobile(phone)) return setError(t.phoneInvalid);
    setBusy(true);
    try {
      const res = await apiCall<{ devCode?: string }>('/auth/otp/request', { method: 'POST', body: { phone, locale: lang } });
      // Local development only: nothing is really sent, so the API hands the code back.
      setDevCode(res.devCode ?? null);
      setCode(res.devCode ?? '');
      setStep('code');
    } catch (e) {
      setError(errorText(e, t, lang));
    } finally {
      setBusy(false);
    }
  }

  async function verify() {
    setError(null);
    setBusy(true);
    try {
      const res = await apiCall<{ token: string }>('/auth/otp/verify', { method: 'POST', body: { phone, code } });
      onLoggedIn(res.token);
    } catch (e) {
      setError(e instanceof ApiError && e.status === 401 ? t.codeInvalid : errorText(e, t, lang));
      setBusy(false);
    }
  }

  return (
    <section className="card">
      <h1>{t.loginTitle}</h1>
      <p className="muted">{t.loginLead}</p>
      {step === 'phone' ? (
        <form onSubmit={(e) => { e.preventDefault(); void send(); }}>
          <label className="field">
            <span>{t.phoneLabel}</span>
            <input value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="06 12 34 56 78"
              type="tel" inputMode="tel" autoComplete="tel" dir="ltr" required autoFocus />
          </label>
          {error && <p className="error" role="alert">{error}</p>}
          <button className="btn primary wide" disabled={busy}>{busy ? t.loading : t.sendCode}</button>
          <p className="muted small">{t.demoHint}</p>
        </form>
      ) : (
        <form onSubmit={(e) => { e.preventDefault(); void verify(); }}>
          <p>{t.codeSentTo} <bdi dir="ltr">{phone}</bdi></p>
          {devCode && <p className="hint">{t.devCodeHint} <strong dir="ltr" className="devcode">{devCode}</strong></p>}
          <label className="field">
            <span>{t.codeLabel}</span>
            <input className="code" value={code} required autoFocus dir="ltr" inputMode="numeric" autoComplete="one-time-code"
              onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))} pattern="\d{6}" placeholder="______" />
          </label>
          {error && <p className="error" role="alert">{error}</p>}
          <button className="btn primary wide" disabled={busy || code.length !== 6}>{busy ? t.loading : t.login}</button>
          <div className="row">
            <button type="button" className="link" onClick={() => { setError(null); setStep('phone'); }}>{t.changeNumber}</button>
            <button type="button" className="link" onClick={() => void send()} disabled={busy}>{t.resend}</button>
          </div>
        </form>
      )}
    </section>
  );
}

// ---------- signup (create the shop) ----------

/** "Salon Amine 2" -> "salon-amine-2". Arabic names give nothing: the owner types the link. */
export function suggestSlug(name: string): string {
  return name.normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase()
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40).replace(/-+$/, '');
}

function Signup({ t, lang, token, onCreated }: { t: DashDict; lang: Lang; token: string; onCreated: (tenantId: string) => void }) {
  const [name, setName] = useState('');
  const [slug, setSlug] = useState('');
  const [slugTouched, setSlugTouched] = useState(false);
  const [ownerName, setOwnerName] = useState('');
  const [status, setStatus] = useState<{ slug: string; available: boolean; reason?: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!slugTouched) setSlug(suggestSlug(name));
  }, [name, slugTouched]);

  // Live check of the link, 300 ms after the owner stops typing.
  useEffect(() => {
    if (!slug) return setStatus(null);
    const timer = setTimeout(() => {
      apiCall<{ slug: string; available: boolean; reason?: string }>(`/public/slug-status?slug=${encodeURIComponent(slug)}`)
        .then(setStatus).catch(() => setStatus(null));
    }, 300);
    return () => clearTimeout(timer);
  }, [slug]);

  const slugMessage = status?.slug === slug
    ? status.available ? t.slugAvailable
      : status.reason === 'taken' ? t.slugTaken : status.reason === 'reserved' ? t.slugReserved : t.slugInvalid
    : null;

  async function create() {
    setError(null);
    setBusy(true);
    try {
      const tenant = await apiCall<{ id: string }>('/tenants', {
        method: 'POST', token, body: { name: name.trim(), slug, ownerDisplayName: ownerName.trim() },
      });
      onCreated(tenant.id);
    } catch (e) {
      setError(errorText(e, t, lang));
      setBusy(false);
    }
  }

  const host = typeof window !== 'undefined' ? window.location.host : '';
  return (
    <section className="card">
      <h1>{t.signupTitle}</h1>
      <p className="muted">{t.signupLead}</p>
      <form onSubmit={(e) => { e.preventDefault(); void create(); }}>
        <label className="field">
          <span>{t.shopName}</span>
          <input value={name} onChange={(e) => setName(e.target.value)} placeholder={t.shopNamePlaceholder} required maxLength={120} autoFocus />
        </label>
        <label className="field">
          <span>{t.shopLink}</span>
          <div className="slug-input" dir="ltr">
            <span className="muted">{host}/</span>
            <input value={slug} required maxLength={40} placeholder="salon-amine" autoCapitalize="off" autoCorrect="off" spellCheck={false}
              onChange={(e) => { setSlugTouched(true); setSlug(e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, '')); }} />
          </div>
          {slugMessage
            ? <span className={`small ${status?.available ? 'ok' : 'error'}`}>{slugMessage}</span>
            : <span className="muted small">{t.shopLinkHint}</span>}
        </label>
        <label className="field">
          <span>{t.yourName}</span>
          <input value={ownerName} onChange={(e) => setOwnerName(e.target.value)} placeholder={t.yourNamePlaceholder} required maxLength={120} />
          <span className="muted small">{t.yourNameHint}</span>
        </label>
        {error && <p className="error" role="alert">{error}</p>}
        <button className="btn primary wide" disabled={busy || !status?.available || status.slug !== slug}>
          {busy ? t.loading : t.createShop}
        </button>
      </form>
    </section>
  );
}
