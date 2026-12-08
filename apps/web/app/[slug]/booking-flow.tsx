'use client';

import { useEffect, useMemo, useState } from 'react';
import { ApiError, apiCall } from '@/lib/api';
import {
  formatDuration, formatInstantDate, formatLocalDate, formatPrice, formatTime,
  isMoroccanMobile, localToday, nextDates,
} from '@/lib/format';
import { BRAND_NAME, dictionaries, type Lang } from '@/lib/i18n';
import type { Booking, PublicPage, Service, Slot, Staff } from '@/lib/types';

const DAYS_AHEAD = 14;
const ANY = 'any';

type Step = 'service' | 'staff' | 'time' | 'phone' | 'code' | 'done';

export default function BookingFlow({ page, lang }: { page: PublicPage; lang: Lang }) {
  const t = dictionaries[lang];
  const { tenant, services, staff } = page;
  const tz = tenant.timezone;

  const [step, setStep] = useState<Step>('service');
  const [service, setService] = useState<Service | null>(null);
  const [staffChoice, setStaffChoice] = useState<string>(ANY);
  const [day, setDay] = useState<string>(() => localToday(tz));
  const [slot, setSlot] = useState<Slot | null>(null);
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [code, setCode] = useState('');
  const [devCode, setDevCode] = useState<string | null>(null);
  const [token, setToken] = useState<string | null>(null);
  const [booking, setBooking] = useState<Booking | null>(null);
  const [cancelled, setCancelled] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [slotsVersion, setSlotsVersion] = useState(0);

  const staffForService = useMemo(
    () => (service ? staff.filter((s) => s.serviceIds.includes(service.id)) : []),
    [service, staff],
  );
  const staffName = (id: string) => staff.find((s) => s.id === id)?.displayName ?? '';
  const days = useMemo(() => nextDates(localToday(tz), DAYS_AHEAD), [tz]);

  function chooseService(s: Service) {
    setService(s);
    setSlot(null);
    setError(null);
    const eligible = staff.filter((x) => x.serviceIds.includes(s.id));
    if (eligible.length <= 1) {
      setStaffChoice(ANY);
      setStep('time');
    } else {
      setStep('staff');
    }
  }

  function chooseStaff(id: string) {
    setStaffChoice(id);
    setSlot(null);
    setStep('time');
  }

  function chooseSlot(s: Slot) {
    setSlot(s);
    setError(null);
    setStep('phone');
  }

  async function sendCode() {
    setError(null);
    if (!isMoroccanMobile(phone)) return setError(t.phoneInvalid);
    setBusy(true);
    try {
      const res = await apiCall<{ devCode?: string }>('/auth/otp/request', { method: 'POST', body: { phone } });
      // Local development only: the API hands back the code because nothing is really sent.
      setDevCode(res.devCode ?? null);
      setCode(res.devCode ?? '');
      setStep('code');
    } catch (e) {
      setError(messageFor(e));
    } finally {
      setBusy(false);
    }
  }

  async function verifyAndBook() {
    if (!service || !slot) return;
    setError(null);
    setBusy(true);
    try {
      let session = token;
      if (!session) {
        try {
          const res = await apiCall<{ token: string }>('/auth/otp/verify', { method: 'POST', body: { phone, code } });
          session = res.token;
          setToken(session);
        } catch (e) {
          if (e instanceof ApiError && e.status === 401) return setError(t.codeInvalid);
          throw e;
        }
      }
      const created = await apiCall<Booking>(`/public/tenants/${tenant.slug}/bookings`, {
        method: 'POST',
        token: session,
        body: {
          serviceId: service.id,
          startsAt: slot.startsAt,
          ...(staffChoice !== ANY ? { staffId: staffChoice } : {}),
          ...(name.trim() ? { customerName: name.trim() } : {}),
        },
      });
      setBooking(created);
      setStep('done');
    } catch (e) {
      if (e instanceof ApiError && e.code === 'SLOT_TAKEN') {
        setSlot(null);
        setSlotsVersion((v) => v + 1); // reload the free times
        setStep('time');
        setError(t.slotTaken);
      } else if (e instanceof ApiError && e.status === 401) {
        // Session expired: ask for a new code.
        setToken(null);
        setStep('phone');
        setError(t.codeInvalid);
      } else {
        setError(messageFor(e));
      }
    } finally {
      setBusy(false);
    }
  }

  async function cancelBooking() {
    if (!booking || !token) return;
    setBusy(true);
    setError(null);
    try {
      await apiCall(`/public/bookings/${booking.id}/cancel`, { method: 'POST', token });
      setCancelled(true);
    } catch (e) {
      setError(messageFor(e));
    } finally {
      setBusy(false);
    }
  }

  function restart() {
    setStep('service');
    setService(null);
    setSlot(null);
    setBooking(null);
    setCancelled(false);
    setError(null);
  }

  function messageFor(e: unknown) {
    if (e instanceof ApiError) {
      if (e.code === 'NETWORK') return t.networkError;
      // The API already answers in Arabic (e.g. "طلبات كثيرة، حاول بعد دقائق").
      if (lang === 'ar' && e.message) return e.message;
    }
    return t.genericError;
  }

  const order: Step[] = ['service', 'staff', 'time', 'phone', 'code', 'done'];
  const reached = (s: Step) => order.indexOf(step) >= order.indexOf(s);

  return (
    <main className="page" dir={t.dir} lang={lang}>
      <header className="shop">
        <div className="avatar" aria-hidden>{tenant.name.trim().charAt(0)}</div>
        <div>
          <p className="muted small">{t.bookAt}</p>
          <h1>{tenant.name}</h1>
        </div>
        <a className="lang" href={`/${tenant.slug}${lang === 'ar' ? '?lang=fr' : ''}`}>{t.otherLang}</a>
      </header>

      {step === 'done' && booking ? (
        <section className="card center" aria-live="polite">
          {cancelled ? (
            <>
              <h2>{t.cancelled}</h2>
              <button className="btn primary" onClick={restart}>{t.bookAnother}</button>
            </>
          ) : (
            <>
              <div className="check" aria-hidden>✓</div>
              <h2>{t.doneTitle}</h2>
              <Summary
                t={t} lang={lang} tz={tz} service={service!} startsAt={booking.startsAt}
                staffName={staffName(booking.staffId)} priceCents={booking.priceCents}
              />
              <p className="muted">{t.doneText}</p>
              <div className="row">
                <button className="btn ghost" onClick={cancelBooking} disabled={busy}>{t.cancelBooking}</button>
                <button className="btn" onClick={restart}>{t.bookAnother}</button>
              </div>
            </>
          )}
          {error && <p className="error" role="alert">{error}</p>}
        </section>
      ) : (
        <>
          {/* 1. Service */}
          <Section
            n={1} title={t.stepService} active={step === 'service'}
            chosen={service ? `${service.name} · ${formatPrice(service.priceCents, lang)}` : null}
            onChange={() => setStep('service')} changeLabel={t.change}
          >
            {services.length === 0 && <p className="muted">{t.noServices}</p>}
            <ul className="list">
              {services.map((s) => (
                <li key={s.id}>
                  <button className={`option ${service?.id === s.id ? 'selected' : ''}`} onClick={() => chooseService(s)}>
                    <span>
                      <strong>{s.name}</strong>
                      <span className="muted small block">{formatDuration(s.durationMinutes, lang)}</span>
                    </span>
                    <span className="price">{formatPrice(s.priceCents, lang)}</span>
                  </button>
                </li>
              ))}
            </ul>
          </Section>

          {/* 2. Staff (skipped when only one person does this service) */}
          {service && staffForService.length > 1 && reached('staff') && (
            <Section
              n={2} title={t.stepStaff} active={step === 'staff'}
              chosen={step !== 'staff' ? (staffChoice === ANY ? t.anyStaff : staffName(staffChoice)) : null}
              onChange={() => setStep('staff')} changeLabel={t.change}
            >
              <ul className="grid">
                <li>
                  <button className={`option tile ${staffChoice === ANY ? 'selected' : ''}`} onClick={() => chooseStaff(ANY)}>
                    <strong>{t.anyStaff}</strong>
                    <span className="muted small">{t.anyStaffHint}</span>
                  </button>
                </li>
                {staffForService.map((s: Staff) => (
                  <li key={s.id}>
                    <button className={`option tile ${staffChoice === s.id ? 'selected' : ''}`} onClick={() => chooseStaff(s.id)}>
                      <span className="avatar sm" aria-hidden>{s.displayName.charAt(0)}</span>
                      <strong>{s.displayName}</strong>
                    </button>
                  </li>
                ))}
              </ul>
            </Section>
          )}

          {/* 3. Day and time */}
          {service && reached('time') && (
            <Section
              n={staffForService.length > 1 ? 3 : 2} title={t.stepDay} active={step === 'time'}
              chosen={slot && step !== 'time' ? `${formatInstantDate(slot.startsAt, tz, lang)} · ${formatTime(slot.startsAt, tz, lang)}` : null}
              onChange={() => setStep('time')} changeLabel={t.change}
            >
              <DayPicker days={days} value={day} onChange={(d) => { setDay(d); setSlot(null); }} t={t} lang={lang} />
              <h3 className="sub">{t.stepTime}</h3>
              <SlotPicker
                key={`${service.id}|${staffChoice}|${day}|${slotsVersion}`}
                slug={tenant.slug} serviceId={service.id} staffId={staffChoice === ANY ? undefined : staffChoice}
                day={day} tz={tz} lang={lang} t={t} selected={slot} onPick={chooseSlot}
              />
              {error && step === 'time' && <p className="error" role="alert">{error}</p>}
            </Section>
          )}

          {/* 4. Phone and OTP */}
          {service && slot && reached('phone') && (
            <section className="card">
              <h2><span className="num">{staffForService.length > 1 ? 4 : 3}</span>{step === 'code' ? t.stepCode : t.stepPhone}</h2>
              <Summary
                t={t} lang={lang} tz={tz} service={service} startsAt={slot.startsAt}
                staffName={staffChoice === ANY ? (slot.staffIds.length === 1 ? staffName(slot.staffIds[0]) : '') : staffName(staffChoice)}
                priceCents={service.priceCents}
              />
              {step === 'phone' && token ? (
                <form onSubmit={(e) => { e.preventDefault(); verifyAndBook(); }}>
                  <p className="muted">{t.phoneLabel}: <bdi dir="ltr">{phone}</bdi></p>
                  {error && <p className="error" role="alert">{error}</p>}
                  <button className="btn primary wide" disabled={busy}>{busy ? t.loading : t.confirm}</button>
                </form>
              ) : step === 'phone' ? (
                <form onSubmit={(e) => { e.preventDefault(); sendCode(); }}>
                  <label className="field">
                    <span>{t.nameLabel}</span>
                    <input value={name} onChange={(e) => setName(e.target.value)} placeholder={t.namePlaceholder}
                      autoComplete="name" maxLength={120} />
                  </label>
                  <label className="field">
                    <span>{t.phoneLabel}</span>
                    <input value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="06 12 34 56 78"
                      type="tel" inputMode="tel" autoComplete="tel" dir="ltr" required />
                    <span className="muted small">{t.phoneHint}</span>
                  </label>
                  {error && <p className="error" role="alert">{error}</p>}
                  <button className="btn primary wide" disabled={busy}>{busy ? t.loading : t.sendCode}</button>
                </form>
              ) : (
                <CodeForm
                  t={t} phone={phone} code={code} setCode={setCode} devCode={devCode} busy={busy} error={error}
                  onSubmit={verifyAndBook} onResend={sendCode}
                  onChangeNumber={() => { setError(null); setStep('phone'); }}
                />
              )}
            </section>
          )}
        </>
      )}

      {tenant.showBranding !== false && (
        <footer className="footer">
          {/* Free plan: "Book via ..." links back to us. Paid plans hide it. */}
          <a href="/">{t.poweredBy} <strong>{BRAND_NAME}</strong></a>
        </footer>
      )}
    </main>
  );
}

function Section(props: {
  n: number; title: string; active: boolean; chosen: string | null;
  onChange: () => void; changeLabel: string; children: React.ReactNode;
}) {
  if (!props.active && props.chosen) {
    return (
      <section className="card collapsed">
        <span className="num done">✓</span>
        <span className="grow">{props.chosen}</span>
        <button className="link" onClick={props.onChange}>{props.changeLabel}</button>
      </section>
    );
  }
  return (
    <section className="card">
      <h2><span className="num">{props.n}</span>{props.title}</h2>
      {props.children}
    </section>
  );
}

function DayPicker({ days, value, onChange, t, lang }: {
  days: string[]; value: string; onChange: (d: string) => void; t: (typeof dictionaries)['ar']; lang: Lang;
}) {
  return (
    <div className="days" role="listbox">
      {days.map((d, i) => {
        const [weekday, num, month] = formatLocalDate(d, lang).split(' ');
        return (
          <button key={d} role="option" aria-selected={d === value} className={`day ${d === value ? 'selected' : ''}`} onClick={() => onChange(d)}>
            <span className="small">{i === 0 ? t.today : i === 1 ? t.tomorrow : weekday}</span>
            <strong>{num}</strong>
            <span className="small muted">{month}</span>
          </button>
        );
      })}
    </div>
  );
}

function SlotPicker(props: {
  slug: string; serviceId: string; staffId?: string; day: string; tz: string; lang: Lang;
  t: (typeof dictionaries)['ar']; selected: Slot | null; onPick: (s: Slot) => void;
}) {
  const { t } = props;
  const [slots, setSlots] = useState<Slot[] | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let alive = true;
    const q = new URLSearchParams({ serviceId: props.serviceId, date: props.day });
    if (props.staffId) q.set('staffId', props.staffId);
    apiCall<{ slots: Slot[] }>(`/public/tenants/${props.slug}/availability?${q}`)
      .then((r) => { if (alive) setSlots(r.slots); })
      .catch(() => { if (alive) setFailed(true); });
    return () => { alive = false; };
  }, [props.slug, props.serviceId, props.staffId, props.day]);

  if (failed) return <p className="error">{t.networkError}</p>;
  if (!slots) return <p className="muted">{t.loading}</p>;
  if (!slots.length) return <p className="muted">{t.noSlots}</p>;
  return (
    <ul className="slots">
      {slots.map((s) => (
        <li key={s.startsAt}>
          <button className={`slot ${props.selected?.startsAt === s.startsAt ? 'selected' : ''}`} onClick={() => props.onPick(s)} dir="ltr">
            {formatTime(s.startsAt, props.tz, props.lang)}
          </button>
        </li>
      ))}
    </ul>
  );
}

function CodeForm(props: {
  t: (typeof dictionaries)['ar']; phone: string; code: string; setCode: (c: string) => void; devCode: string | null;
  busy: boolean; error: string | null; onSubmit: () => void; onResend: () => void; onChangeNumber: () => void;
}) {
  const { t } = props;
  return (
    <form onSubmit={(e) => { e.preventDefault(); props.onSubmit(); }}>
      <p>{t.codeSentTo} <bdi dir="ltr">{props.phone}</bdi></p>
      {props.devCode && (
        <p className="hint">{t.devCodeHint} <strong dir="ltr" className="devcode">{props.devCode}</strong></p>
      )}
      <label className="field">
        <span>{t.stepCode}</span>
        <input
          className="code" value={props.code} required autoFocus dir="ltr"
          onChange={(e) => props.setCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
          inputMode="numeric" autoComplete="one-time-code" pattern="\d{6}" placeholder="______"
        />
      </label>
      {props.error && <p className="error" role="alert">{props.error}</p>}
      <button className="btn primary wide" disabled={props.busy || props.code.length !== 6}>{props.busy ? t.loading : t.confirm}</button>
      <div className="row">
        <button type="button" className="link" onClick={props.onChangeNumber}>{t.changeNumber}</button>
        <button type="button" className="link" onClick={props.onResend} disabled={props.busy}>{t.resend}</button>
      </div>
    </form>
  );
}

function Summary(props: {
  t: (typeof dictionaries)['ar']; lang: Lang; tz: string; service: Service; startsAt: string; staffName: string; priceCents: number;
}) {
  const { t, lang, tz } = props;
  return (
    <dl className="summary">
      <div><dt>{props.service.name}</dt><dd>{formatPrice(props.priceCents, lang)}</dd></div>
      <div>
        <dt>{formatInstantDate(props.startsAt, tz, lang)}</dt>
        <dd dir="ltr">{formatTime(props.startsAt, tz, lang)}</dd>
      </div>
      {props.staffName && <div><dt>{t.with} {props.staffName}</dt><dd>{formatDuration(props.service.durationMinutes, lang)}</dd></div>}
    </dl>
  );
}
