import { INestApplication, Injectable } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { DateTime } from 'luxon';
import request from 'supertest';
import { AppModule } from '../src/app.module.js';
import { configureApp } from '../src/bootstrap.js';
import { OtpSender } from '../src/modules/identity/otp-sender.js';

@Injectable()
export class CapturingOtpSender extends OtpSender {
  readonly last = new Map<string, string>();
  async send(phone: string, code: string) { this.last.set(phone, code); }
}

export async function createApp() {
  const otp = new CapturingOtpSender();
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(OtpSender).useValue(otp)
    .compile();
  const app = configureApp(moduleRef.createNestApplication());
  await app.init();
  return { app, otp, moduleRef };
}

let phoneSeq = 10_000_000;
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
