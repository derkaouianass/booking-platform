import { INestApplication } from '@nestjs/common';
import { Pool } from 'pg';
import request from 'supertest';
import { BookingOutbox } from '../src/modules/booking/booking-outbox.js';
import { ReminderService } from '../src/modules/notifications/reminder.service.js';
import { planReminders } from '../src/modules/notifications/reminder-policy.js';
import { BookingSnapshot } from '../src/shared/events/events.js';
import { InProcessEventBus } from '../src/shared/events/in-process-event-bus.js';
import { ChannelError, DisabledSmsChannel } from '../src/shared/messaging/channels.js';
import { render } from '../src/shared/messaging/messages.js';
import { DeliveryError, Messenger } from '../src/shared/messaging/messenger.js';
import { WhatsAppCloudChannel } from '../src/shared/messaging/whatsapp-cloud.channel.js';
import {
  CapturingOtpSender, FakeSms, FakeWhatsApp, casablanca, createApp, login, nextPhone, seedShop, upcomingMonday,
} from './helpers.js';

const HOUR = 3_600_000;
const names = { otp: 'otp_code', reminder_24h: 'booking_reminder_24h', reminder_2h: 'booking_reminder_2h' };
const snapshot = (over: Partial<BookingSnapshot> = {}): BookingSnapshot => ({
  bookingId: crypto.randomUUID(), staffId: crypto.randomUUID(), serviceId: crypto.randomUUID(),
  customerPhone: '+212612345678', customerName: 'Sara',
  startsAt: '2026-12-15T10:30:00Z', endsAt: '2026-12-15T11:00:00Z', timezone: 'Africa/Casablanca',
  tenantName: 'صالون أمين', tenantSlug: 'salon-amine', locale: 'ar-MA', serviceName: 'حلاقة', staffName: 'أمين',
  ...over,
});

describe('Reminder policy', () => {
  const start = new Date('2026-12-15T10:30:00Z');

  it('plans 24h and 2h reminders for a booking made days ahead', () => {
    const plans = planReminders(start, new Date('2026-12-10T09:00:00Z'));
    expect(plans.map((p) => [p.kind, p.sendAt.toISOString(), p.expiresAt.toISOString()])).toEqual([
      ['reminder_24h', '2026-12-14T10:30:00.000Z', '2026-12-14T16:30:00.000Z'],
      ['reminder_2h', '2026-12-15T08:30:00.000Z', '2026-12-15T10:00:00.000Z'],
    ]);
  });

  it('skips the 24h reminder when booking 5 hours ahead, and both when booking 1 hour ahead', () => {
    expect(planReminders(start, new Date(+start - 5 * HOUR)).map((p) => p.kind)).toEqual(['reminder_2h']);
    expect(planReminders(start, new Date(+start - 1 * HOUR))).toEqual([]);
  });
});

describe('Message rendering', () => {
  it('OTP uses the authentication template with the code in the body and the copy-code button', () => {
    const { whatsapp, sms } = render({ kind: 'otp', to: '+212612345678', locale: 'ar', code: '123456', ttlMinutes: 5 }, names);
    expect(whatsapp).toEqual({
      name: 'otp_code', language: 'ar',
      components: [
        { type: 'body', parameters: [{ type: 'text', text: '123456' }] },
        { type: 'button', sub_type: 'url', index: '0', parameters: [{ type: 'text', text: '123456' }] },
      ],
    });
    expect(sms).toContain('123456');
  });

  it('reminders show the local Moroccan date and time, in Arabic or French', () => {
    const ar = render({ kind: 'reminder_24h', to: '+212612345678', locale: 'ar', booking: snapshot() }, names);
    expect(FakeWhatsApp.bodyParams(ar.whatsapp)).toEqual(['صالون أمين', 'حلاقة', 'الثلاثاء 15 دجنبر', '10:30', 'أمين']);
    const fr = render({ kind: 'reminder_2h', to: '+212612345678', locale: 'fr', booking: snapshot() }, names);
    expect(fr.whatsapp.language).toBe('fr');
    expect(FakeWhatsApp.bodyParams(fr.whatsapp)).toEqual(['صالون أمين', '10:30', 'حلاقة']);
    expect(fr.sms).toContain("aujourd'hui à 10:30");
  });

  it('uses the tenant timezone (May 2026 was GMT+1 in Morocco)', () => {
    const r = render({ kind: 'reminder_2h', to: '+212612345678', locale: 'ar',
      booking: snapshot({ startsAt: '2026-05-12T09:00:00Z' }) }, names);
    expect(FakeWhatsApp.bodyParams(r.whatsapp)[1]).toBe('10:00');
  });
});

describe('WhatsApp Cloud API channel', () => {
  const opts = { apiVersion: 'v27.0', phoneNumberId: '1055', accessToken: 'tok' };
  const reply = (status: number, body: unknown) => async () => new Response(JSON.stringify(body), { status });

  it('posts a template message and returns the wamid', async () => {
    const calls: [string, RequestInit][] = [];
    const ch = new WhatsAppCloudChannel(opts, (async (url: string, init: RequestInit) => {
      calls.push([url, init]);
      return reply(200, { messages: [{ id: 'wamid.ABC' }] })();
    }) as any);
    const r = await ch.sendTemplate('+212612345678', { name: 'otp_code', language: 'ar', components: [] });
    expect(r.providerMessageId).toBe('wamid.ABC');
    expect(calls[0][0]).toBe('https://graph.facebook.com/v27.0/1055/messages');
    expect((calls[0][1].headers as any).Authorization).toBe('Bearer tok');
    expect(JSON.parse(calls[0][1].body as string)).toEqual({
      messaging_product: 'whatsapp', recipient_type: 'individual', to: '212612345678', type: 'template',
      template: { name: 'otp_code', language: { code: 'ar' }, components: [] },
    });
  });

  it('classifies errors: throttling is retryable, a template problem is not', async () => {
    const throttled = new WhatsAppCloudChannel(opts, reply(400, { error: { code: 130429, message: 'Rate limit hit' } }) as any);
    await expect(throttled.sendTemplate('+212612345678', { name: 'x', language: 'ar', components: [] }))
      .rejects.toMatchObject({ retryable: true, code: 130429 });
    const badTemplate = new WhatsAppCloudChannel(opts, reply(404, { error: { code: 132001, message: 'Template does not exist' } }) as any);
    await expect(badTemplate.sendTemplate('+212612345678', { name: 'x', language: 'ar', components: [] }))
      .rejects.toMatchObject({ retryable: false, code: 132001 });
    const down = new WhatsAppCloudChannel(opts, (async () => { throw new TypeError('fetch failed'); }) as any);
    await expect(down.sendTemplate('+212612345678', { name: 'x', language: 'ar', components: [] }))
      .rejects.toMatchObject({ retryable: true });
  });
});

describe('Messenger fallback', () => {
  const otpMsg = { kind: 'otp' as const, to: '+212612345678', locale: 'ar' as const, code: '654321', ttlMinutes: 5 };

  it('falls back to SMS when WhatsApp refuses the message', async () => {
    const wa = new FakeWhatsApp(); const sms = new FakeSms();
    wa.failures.push(new ChannelError('131026 undeliverable', false));
    const d = await new Messenger(wa, sms, names).send(otpMsg);
    expect(d.channel).toBe('sms');
    expect(sms.sent[0].text).toContain('654321');
  });

  it('can prefer SMS ("send me the code by SMS")', async () => {
    const wa = new FakeWhatsApp(); const sms = new FakeSms();
    expect((await new Messenger(wa, sms, names).send(otpMsg, { prefer: 'sms' })).channel).toBe('sms');
    expect(wa.sent).toHaveLength(0);
  });

  it('without an SMS provider, a WhatsApp failure surfaces as a DeliveryError that keeps retryability', async () => {
    const wa = new FakeWhatsApp();
    wa.failures.push(new ChannelError('timeout', true));
    const err = await new Messenger(wa, new DisabledSmsChannel(), names).send(otpMsg).catch((e) => e);
    expect(err).toBeInstanceOf(DeliveryError);
    expect(err.retryable).toBe(true);
  });
});

describe('Notifications end to end', () => {
  let app: INestApplication;
  let otp: CapturingOtpSender;
  let whatsapp: FakeWhatsApp;
  let sms: FakeSms;
  let reminders: ReminderService;
  let outbox: BookingOutbox;
  let pool: Pool;
  const day = upcomingMonday();

  beforeAll(async () => {
    ({ app, otp, whatsapp, sms } = await createApp());
    reminders = app.get(ReminderService);
    outbox = app.get(BookingOutbox);
    pool = new Pool({ connectionString: process.env.DATABASE_URL });
  });
  afterAll(async () => { await pool.end(); await app.close(); });
  beforeEach(() => {
    whatsapp.sent.length = 0; whatsapp.failures.length = 0;
    sms.sent.length = 0; sms.failures.length = 0; sms.enabled = true;
  });

  const book = async (hhmm: string) => {
    const shop = await seedShop(app, otp);
    const customer = await login(app, otp);
    const booking = (await request(app.getHttpServer()).post(`/v1/public/tenants/${shop.slug}/bookings`)
      .set('Authorization', `Bearer ${customer.token}`)
      .send({ serviceId: shop.service.id, startsAt: casablanca(day, hhmm) }).expect(201)).body;
    return { shop, customer, booking, start: new Date(booking.startsAt) };
  };
  const rows = async (bookingId: string) => (await pool.query(
    `SELECT kind, status, channel, attempts, send_at FROM notifications.scheduled_messages
     WHERE booking_id = $1 ORDER BY send_at`, [bookingId])).rows;
  /** Run the dispatcher at a given instant; also resolves rows other tests left due earlier. */
  const dispatchAt = (t: Date) => reminders.dispatchDue(t, 500);
  const sentFor = (phone: string) => whatsapp.sent.filter((m) => m.to === phone);

  it('a booking gets a WhatsApp reminder 24h before and another 2h before, nothing else', async () => {
    const { booking, customer, start } = await book('10:00');
    expect((await rows(booking.id)).map((r) => [r.kind, r.status])).toEqual([['reminder_24h', 'pending'], ['reminder_2h', 'pending']]);

    await dispatchAt(new Date(+start - 25 * HOUR));
    expect(sentFor(customer.phone)).toHaveLength(0);

    await dispatchAt(new Date(+start - 24 * HOUR + 60_000));
    expect(sentFor(customer.phone).map((m) => m.template.name)).toEqual(['booking_reminder_24h']);
    expect(FakeWhatsApp.bodyParams(sentFor(customer.phone)[0].template)).toEqual(
      expect.arrayContaining(['صالون أمين', 'حلاقة', '10:00', 'Amine']));

    await dispatchAt(new Date(+start - 2 * HOUR + 60_000));
    await dispatchAt(new Date(+start - 40 * 60_000));
    expect(sentFor(customer.phone).map((m) => m.template.name)).toEqual(['booking_reminder_24h', 'booking_reminder_2h']);
    expect((await rows(booking.id)).map((r) => [r.status, r.channel])).toEqual([['sent', 'whatsapp'], ['sent', 'whatsapp']]);
  });

  it('a cancelled booking never gets a reminder', async () => {
    const { booking, customer, start } = await book('10:30');
    await request(app.getHttpServer()).post(`/v1/public/bookings/${booking.id}/cancel`)
      .set('Authorization', `Bearer ${customer.token}`).expect(200);
    expect((await rows(booking.id)).map((r) => r.status)).toEqual(['cancelled', 'cancelled']);

    await dispatchAt(new Date(+start - 24 * HOUR + 60_000));
    await dispatchAt(new Date(+start - 2 * HOUR + 60_000));
    expect(sentFor(customer.phone)).toHaveLength(0);
  });

  it('cancelling between the two reminders stops the second one', async () => {
    const { booking, shop, customer, start } = await book('11:00');
    await dispatchAt(new Date(+start - 24 * HOUR + 60_000));
    await request(app.getHttpServer()).post(`/v1/tenants/${shop.tenant.id}/bookings/${booking.id}/cancel`)
      .set(shop.auth).expect(200);
    await dispatchAt(new Date(+start - 2 * HOUR + 60_000));
    expect(sentFor(customer.phone).map((m) => m.template.name)).toEqual(['booking_reminder_24h']);
    expect((await rows(booking.id)).map((r) => r.status)).toEqual(['sent', 'cancelled']);
  });

  it('handlers are idempotent and order-safe (duplicate events, cancel processed before create)', async () => {
    const b = snapshot({ startsAt: new Date(Date.now() + 10 * 24 * HOUR).toISOString(), customerPhone: '+212699000001' });
    const tenantId = crypto.randomUUID();
    await reminders.schedule(tenantId, b);
    await reminders.schedule(tenantId, b);
    expect(await rows(b.bookingId)).toHaveLength(2);

    const late = snapshot({ startsAt: b.startsAt, customerPhone: '+212699000002' });
    await reminders.cancel(tenantId, late);
    await reminders.schedule(tenantId, late);
    expect((await rows(late.bookingId)).map((r) => r.status)).toEqual(['cancelled', 'cancelled']);
  });

  it('retries temporary failures, falls back to SMS, and never sends a stale reminder', async () => {
    const { booking, customer, start } = await book('11:30');
    const t24 = new Date(+start - 24 * HOUR + 60_000);

    sms.enabled = false;
    whatsapp.failures.push(new ChannelError('WhatsApp error 131000: Something went wrong', true));
    await dispatchAt(t24);
    let [r24] = await rows(booking.id);
    expect([r24.status, r24.attempts]).toEqual(['pending', 1]);

    // Next try: WhatsApp refuses for good, SMS is back: delivered by SMS.
    sms.enabled = true;
    whatsapp.failures.push(new ChannelError('WhatsApp error 132001: template missing', false));
    await dispatchAt(new Date(+t24 + 2 * 60_000));
    [r24] = await rows(booking.id);
    expect([r24.status, r24.channel, r24.attempts]).toEqual(['sent', 'sms', 2]);
    expect(sms.sent.find((m) => m.to === customer.phone)!.text).toContain('Amine');

    // Server down from 2h before until 20 minutes before: the 2h reminder expires instead of arriving late.
    await dispatchAt(new Date(+start - 20 * 60_000));
    expect((await rows(booking.id))[1].status).toBe('expired');
    expect(sentFor(customer.phone)).toHaveLength(0);
  });

  it('a failing subscriber does not lose the event: the outbox retries it', async () => {
    const bus = app.get(InProcessEventBus);
    let failNext = true;
    bus.subscribe('BookingCreated', () => { if (failNext) { failNext = false; throw new Error('subscriber down'); } });
    const { booking } = await book('12:00');
    const pending = async () => (await pool.query(
      `SELECT attempts, published_at FROM booking.outbox WHERE payload->'payload'->>'bookingId' = $1`, [booking.id])).rows[0];
    expect(await pending()).toMatchObject({ attempts: 1, published_at: null });

    await pool.query(`UPDATE booking.outbox SET next_attempt_at = now() WHERE published_at IS NULL`);
    await outbox.relay();
    expect((await pending()).published_at).not.toBeNull();
    expect(await rows(booking.id)).toHaveLength(2); // reminders still scheduled exactly once
  });
});

describe('OTP over WhatsApp', () => {
  let app: INestApplication;
  let whatsapp: FakeWhatsApp;
  let sms: FakeSms;

  beforeAll(async () => { ({ app, whatsapp, sms } = await createApp({ realOtp: true })); });
  afterAll(async () => { await app.close(); });

  it('sends the code with the authentication template, and the code logs the user in', async () => {
    const phone = nextPhone();
    const r = await request(app.getHttpServer()).post('/v1/auth/otp/request').send({ phone }).expect(202);
    const msg = whatsapp.sent.find((m) => m.to === r.body.phone)!;
    expect(msg.template).toMatchObject({ name: 'otp_code', language: 'ar' });
    const [code] = FakeWhatsApp.bodyParams(msg.template);
    expect(code).toMatch(/^\d{6}$/);
    expect((msg.template.components as any[])[1].parameters[0].text).toBe(code);
    await request(app.getHttpServer()).post('/v1/auth/otp/verify').send({ phone, code }).expect(200);
  });

  it('sends by SMS on request, in French when asked', async () => {
    const phone = nextPhone();
    const r = await request(app.getHttpServer()).post('/v1/auth/otp/request')
      .send({ phone, channel: 'sms', locale: 'fr' }).expect(202);
    expect(sms.sent.find((m) => m.to === r.body.phone)!.text).toMatch(/^\d{6} est votre code/);
  });

  it('answers 503 OTP_NOT_DELIVERED when no channel can deliver', async () => {
    sms.enabled = false;
    whatsapp.failures.push(new ChannelError('WhatsApp error 190: token expired', false));
    const r = await request(app.getHttpServer()).post('/v1/auth/otp/request').send({ phone: nextPhone() }).expect(503);
    expect(r.body.code).toBe('OTP_NOT_DELIVERED');
    sms.enabled = true;
  });
});
