import { INestApplication, Injectable } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { DateTime } from 'luxon';
import request from 'supertest';
import { AppModule } from '../src/app.module.js';
import { configureApp } from '../src/bootstrap.js';
import { OtpSender } from '../src/modules/identity/otp-sender.js';
import { DatabaseService } from '../src/shared/database/database.service.js';
import { ChannelError, SendResult, SmsChannel, TemplateMessage, WhatsAppChannel } from '../src/shared/messaging/channels.js';

@Injectable()
export class CapturingOtpSender extends OtpSender {
  readonly last = new Map<string, string>();
  async send(phone: string, code: string) { this.last.set(phone, code); }
}

/** In-memory WhatsApp: records messages; queue errors in `failures` to simulate outages. */
export class FakeWhatsApp extends WhatsAppChannel {
  readonly sent: { to: string; template: TemplateMessage }[] = [];
  failures: ChannelError[] = [];
  private seq = 0;
  async sendTemplate(to: string, template: TemplateMessage): Promise<SendResult> {
    const failure = this.failures.shift();
    if (failure) throw failure;
    this.sent.push({ to, template });
    return { providerMessageId: `wamid.fake-${++this.seq}` };
  }
  /** Values of the body parameters, in order. */
  static bodyParams(t: TemplateMessage): string[] {
    return ((t.components as any[]).find((c) => c.type === 'body')?.parameters ?? []).map((p: any) => p.text);
  }
}

export class FakeSms extends SmsChannel {
  enabled = true;
  readonly sent: { to: string; text: string }[] = [];
  failures: ChannelError[] = [];
  async sendText(to: string, text: string): Promise<SendResult> {
    const failure = this.failures.shift();
    if (failure) throw failure;
    this.sent.push({ to, text });
    return { providerMessageId: `sms-${this.sent.length}` };
  }
}

/**
 * Boots the whole app against the test database with fake channels.
 * By default OTP codes are captured directly; pass realOtp to send them
 * through the Messenger (and the fake WhatsApp/SMS channels).
 */
export async function createApp(opts: { realOtp?: boolean } = {}) {
  const otp = new CapturingOtpSender();
  const whatsapp = new FakeWhatsApp();
  const sms = new FakeSms();
  let builder = Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(WhatsAppChannel).useValue(whatsapp)
    .overrideProvider(SmsChannel).useValue(sms);
  if (!opts.realOtp) builder = builder.overrideProvider(OtpSender).useValue(otp);
  const moduleRef = await builder.compile();
  const app = configureApp(moduleRef.createNestApplication());
  await app.init();
  return { app, otp, whatsapp, sms, moduleRef };
}

// Test files share one database: start each file at a different offset (files run one after another).
let phoneSeq = 10_000_000 + (Date.now() % 80_000) * 1000;
/** Unique valid Moroccan mobile number in local format (06XXXXXXXX). */
export const nextPhone = () => `06${phoneSeq++}`;

export async function login(app: INestApplication, otp: CapturingOtpSender, localPhone = nextPhone()) {
  const req = await request(app.getHttpServer()).post('/v1/auth/otp/request').send({ phone: localPhone }).expect(202);
  const code = otp.last.get(req.body.phone)!;
  const res = await request(app.getHttpServer()).post('/v1/auth/otp/verify').send({ phone: localPhone, code }).expect(200);
  return { token: res.body.token as string, phone: req.body.phone as string, userId: res.body.user.userId as string };
}

/** A Monday at least a week ahead, as a local ISO date in Africa/Casablanca. */
export function upcomingMonday(): string {
  let d = DateTime.now().setZone('Africa/Casablanca').plus({ days: 7 }).startOf('day');
  while (d.weekday !== 1) d = d.plus({ days: 1 });
  return d.toISODate()!;
}

/** Absolute instant (UTC ISO) for a local wall-clock time on a date in Africa/Casablanca. */
export const casablanca = (date: string, hhmm: string) =>
  DateTime.fromISO(`${date}T${hhmm}`, { zone: 'Africa/Casablanca' }).toUTC().toISO({ suppressMilliseconds: true })!;

let slugSeq = 0;
/** Creates a shop with one 30-minute haircut service and the given staff working Mon 09:00-13:00. */
export async function seedShop(app: INestApplication, otp: CapturingOtpSender, staffNames = ['Amine']) {
  const owner = await login(app, otp);
  const http = () => request(app.getHttpServer());
  const auth = { Authorization: `Bearer ${owner.token}` };
  const slug = `salon-test-${Date.now().toString(36)}-${slugSeq++}`;
  const tenant = (await http().post('/v1/tenants').set(auth).send({ slug, name: 'صالون أمين' }).expect(201)).body;
  // The free plan allows one staff member: shops with a team are on the "team" plan.
  if (staffNames.length > 1) await setPlan(app, tenant.id, 'team');
  const service = (await http().post(`/v1/tenants/${tenant.id}/services`).set(auth)
    .send({ name: 'حلاقة', durationMinutes: 30, priceCents: 5000 }).expect(201)).body;
  const staff = [];
  for (const displayName of staffNames) {
    const s = (await http().post(`/v1/tenants/${tenant.id}/staff`).set(auth)
      .send({ displayName, serviceIds: [service.id] }).expect(201)).body;
    await http().put(`/v1/tenants/${tenant.id}/staff/${s.id}/working-hours`).set(auth)
      .send({ entries: [{ weekday: 1, start: '09:00', end: '13:00' }] }).expect(204);
    staff.push(s);
  }
  return { owner, auth, tenant, service, staff, slug };
}

/** Billing does not exist yet: tests change a shop's plan directly in the database. */
export async function setPlan(app: INestApplication, tenantId: string, plan: 'free' | 'pro' | 'team') {
  await app.get(DatabaseService).query('UPDATE business.tenants SET plan = $2 WHERE id = $1', [tenantId, plan]);
}
