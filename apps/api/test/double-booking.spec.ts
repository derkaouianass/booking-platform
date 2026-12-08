import { INestApplication } from '@nestjs/common';
import { Pool } from 'pg';
import request from 'supertest';
import { InProcessEventBus } from '../src/shared/events/in-process-event-bus.js';
import { AppEvent } from '../src/shared/events/events.js';
import { CapturingOtpSender, casablanca, createApp, login, seedShop, upcomingMonday } from './helpers.js';

describe('Double booking is impossible', () => {
  let app: INestApplication;
  let otp: CapturingOtpSender;
  let bus: InProcessEventBus;
  let pool: Pool;
  const events: AppEvent[] = [];
  const day = upcomingMonday();

  beforeAll(async () => {
    ({ app, otp } = await createApp());
    bus = app.get(InProcessEventBus);
    bus.subscribe('BookingCreated', (e) => { events.push(e); });
    bus.subscribe('BookingCancelled', (e) => { events.push(e); });
    pool = new Pool({ connectionString: process.env.DATABASE_URL });
  });
  afterAll(async () => { await pool.end(); await app.close(); });

  describe('at the database level (exclusion constraint)', () => {
    const tenant = '00000000-0000-0000-0000-000000000001';
    const staffA = '00000000-0000-0000-0000-00000000000a';
    const staffB = '00000000-0000-0000-0000-00000000000b';
    const service = '00000000-0000-0000-0000-0000000000f1';
    const insert = (staff: string, from: string, to: string, status = 'confirmed') => pool.query(
      `INSERT INTO booking.bookings (tenant_id, staff_id, service_id, customer_phone, period, price_cents, status)
       VALUES ($1, $2, $3, '+212612345678', tstzrange($4, $5, '[)'), 0, $6) RETURNING id`,
      [tenant, staff, service, from, to, status]);

    it('rejects an overlapping range for the same staff member with 23P01', async () => {
      await insert(staffA, '2030-01-07T10:00:00Z', '2030-01-07T10:30:00Z');
      await expect(insert(staffA, '2030-01-07T10:15:00Z', '2030-01-07T10:45:00Z'))
        .rejects.toMatchObject({ code: '23P01', constraint: 'bookings_no_overlap' });
      await expect(insert(staffA, '2030-01-07T09:00:00Z', '2030-01-07T12:00:00Z'))
        .rejects.toMatchObject({ code: '23P01' });
    });

    it('allows back-to-back bookings (half-open ranges)', async () => {
      await expect(insert(staffA, '2030-01-07T10:30:00Z', '2030-01-07T11:00:00Z')).resolves.toBeDefined();
      await expect(insert(staffA, '2030-01-07T09:30:00Z', '2030-01-07T10:00:00Z')).resolves.toBeDefined();
    });

    it('allows the same time for a different staff member', async () => {
      await expect(insert(staffB, '2030-01-07T10:00:00Z', '2030-01-07T10:30:00Z')).resolves.toBeDefined();
    });

    it('a cancelled booking frees the slot', async () => {
      const { rows } = await insert(staffA, '2030-01-08T10:00:00Z', '2030-01-08T10:30:00Z');
      await pool.query(`UPDATE booking.bookings SET status = 'cancelled' WHERE id = $1`, [rows[0].id]);
      await expect(insert(staffA, '2030-01-08T10:00:00Z', '2030-01-08T10:30:00Z')).resolves.toBeDefined();
    });

    it('rejects closed or inverted ranges', async () => {
      await expect(pool.query(
        `INSERT INTO booking.bookings (tenant_id, staff_id, service_id, customer_phone, period, price_cents)
         VALUES ($1, $2, $3, '+212612345678', tstzrange('2030-02-01T10:00Z', '2030-02-01T10:30Z', '[]'), 0)`,
        [tenant, staffA, service])).rejects.toMatchObject({ code: '23514' });
    });
  });

  describe('through the API under concurrency', () => {
    it('20 customers racing for the same slot: exactly one wins, 19 get 409 SLOT_TAKEN', async () => {
      const shop = await seedShop(app, otp);
      const customers = await Promise.all(Array.from({ length: 20 }, () => login(app, otp)));
      const startsAt = casablanca(day, '10:00');
      const results = await Promise.all(customers.map((c) =>
        request(app.getHttpServer()).post(`/v1/public/tenants/${shop.slug}/bookings`)
          .set('Authorization', `Bearer ${c.token}`)
          .send({ serviceId: shop.service.id, staffId: shop.staff[0].id, startsAt })));
      const statuses = results.map((r) => r.status).sort();
      expect(statuses.filter((s) => s === 201)).toHaveLength(1);
      expect(statuses.filter((s) => s === 409)).toHaveLength(19);
      expect(results.find((r) => r.status === 409)!.body.code).toBe('SLOT_TAKEN');

      const { rows } = await pool.query(
        `SELECT count(*)::int AS n FROM booking.bookings WHERE staff_id = $1 AND status <> 'cancelled'`, [shop.staff[0].id]);
      expect(rows[0].n).toBe(1);
    });

    it('an overlapping (not identical) request is also rejected', async () => {
      const shop = await seedShop(app, otp);
      const [a, b] = [await login(app, otp), await login(app, otp)];
      const book = (token: string, hhmm: string) => request(app.getHttpServer())
        .post(`/v1/public/tenants/${shop.slug}/bookings`).set('Authorization', `Bearer ${token}`)
        .send({ serviceId: shop.service.id, staffId: shop.staff[0].id, startsAt: casablanca(day, hhmm) });
      await book(a.token, '11:00').expect(201);
      await book(b.token, '11:15').expect(409);
      await book(b.token, '11:30').expect(201); // back-to-back is fine
    });

    it('without a chosen staff member, concurrent requests are spread across free staff', async () => {
      const shop = await seedShop(app, otp, ['Amine', 'Youssef']);
      const customers = await Promise.all([1, 2, 3].map(() => login(app, otp)));
      const startsAt = casablanca(day, '09:30');
      const results = await Promise.all(customers.map((c) =>
        request(app.getHttpServer()).post(`/v1/public/tenants/${shop.slug}/bookings`)
          .set('Authorization', `Bearer ${c.token}`).send({ serviceId: shop.service.id, startsAt })));
      const ok = results.filter((r) => r.status === 201);
      expect(ok).toHaveLength(2);
      expect(new Set(ok.map((r) => r.body.staffId)).size).toBe(2);
      expect(results.filter((r) => r.status === 409)).toHaveLength(1);
    });
  });

  describe('booking lifecycle', () => {
    it('booked slots disappear from availability, events fire, and cancelling frees the slot', async () => {
      const shop = await seedShop(app, otp);
      const customer = await login(app, otp);
      const startsAt = casablanca(day, '12:00');
      const slots = async () => (await request(app.getHttpServer())
        .get(`/v1/public/tenants/${shop.slug}/availability`)
        .query({ serviceId: shop.service.id, date: day }).expect(200)).body.slots.map((s: any) => s.startsAt);

      expect((await slots())).toContain(new Date(startsAt).toISOString());

      const booking = (await request(app.getHttpServer()).post(`/v1/public/tenants/${shop.slug}/bookings`)
        .set('Authorization', `Bearer ${customer.token}`)
        .send({ serviceId: shop.service.id, startsAt, customerName: 'Sara' }).expect(201)).body;
      expect(booking).toMatchObject({ customerPhone: customer.phone, priceCents: 5000, status: 'confirmed' });

      const after = await slots();
      expect(after).not.toContain(new Date(startsAt).toISOString());
      expect(after).not.toContain(new Date(+new Date(startsAt) - 15 * 60_000).toISOString()); // 11:45 would overlap

      await bus.drain();
      expect(events).toContainEqual(expect.objectContaining({
        type: 'BookingCreated', tenantId: shop.tenant.id,
        payload: expect.objectContaining({ bookingId: booking.id, timezone: 'Africa/Casablanca', startsAt: booking.startsAt }),
      }));

      // Another customer cannot cancel it.
      const stranger = await login(app, otp);
      await request(app.getHttpServer()).post(`/v1/public/bookings/${booking.id}/cancel`)
        .set('Authorization', `Bearer ${stranger.token}`).expect(403);

      await request(app.getHttpServer()).post(`/v1/public/bookings/${booking.id}/cancel`)
        .set('Authorization', `Bearer ${customer.token}`).expect(200);
      await bus.drain();
      expect(events).toContainEqual(expect.objectContaining({
        type: 'BookingCancelled', payload: expect.objectContaining({ bookingId: booking.id, cancelledBy: 'customer' }),
      }));
      expect(await slots()).toContain(new Date(startsAt).toISOString());

      // Owner calendar
      const cal = (await request(app.getHttpServer()).get(`/v1/tenants/${shop.tenant.id}/bookings`).set(shop.auth)
        .query({ from: casablanca(day, '00:00'), to: casablanca(day, '23:59') }).expect(200)).body;
      expect(cal.map((b: any) => b.id)).toContain(booking.id);
    });

    it('rejects bookings outside working hours, in the past, or without a timezone', async () => {
      const shop = await seedShop(app, otp);
      const c = await login(app, otp);
      const post = (startsAt: string) => request(app.getHttpServer()).post(`/v1/public/tenants/${shop.slug}/bookings`)
        .set('Authorization', `Bearer ${c.token}`).send({ serviceId: shop.service.id, startsAt });
      await post(casablanca(day, '12:45')).expect(400); // 12:45-13:15 overruns 13:00
      await post(casablanca(day, '08:30')).expect(400);
      await post('2020-01-06T10:00:00Z').expect(400);
      await post(`${day}T10:00:00`).expect(400); // ambiguous local time
    });

    it('requires a verified phone to book', async () => {
      const shop = await seedShop(app, otp);
      await request(app.getHttpServer()).post(`/v1/public/tenants/${shop.slug}/bookings`)
        .send({ serviceId: shop.service.id, startsAt: casablanca(day, '10:00') }).expect(401);
    });
  });

  describe('tenant isolation and identity', () => {
    it("an owner cannot manage another shop", async () => {
      const shop = await seedShop(app, otp);
      const intruder = await login(app, otp);
      await request(app.getHttpServer()).post(`/v1/tenants/${shop.tenant.id}/services`)
        .set('Authorization', `Bearer ${intruder.token}`)
        .send({ name: 'x', durationMinutes: 30, priceCents: 0 }).expect(403);
    });

    it('slugs are unique', async () => {
      const shop = await seedShop(app, otp);
      await request(app.getHttpServer()).post('/v1/tenants').set(shop.auth)
        .send({ slug: shop.slug, name: 'copy' }).expect(409);
    });

    it('normalizes Moroccan numbers to E.164 and rejects a wrong OTP', async () => {
      const r = await request(app.getHttpServer()).post('/v1/auth/otp/request').send({ phone: '0661 23 45 67' }).expect(202);
      expect(r.body.phone).toBe('+212661234567');
      await request(app.getHttpServer()).post('/v1/auth/otp/verify')
        .send({ phone: '+212661234567', code: otp.last.get('+212661234567') === '000000' ? '111111' : '000000' }).expect(401);
      await request(app.getHttpServer()).post('/v1/auth/otp/verify')
        .send({ phone: '00212661234567', code: otp.last.get('+212661234567') }).expect(200);
    });

    it('rate-limits OTP requests per phone', async () => {
      const phone = '0677000001';
      for (let i = 0; i < 3; i++) await request(app.getHttpServer()).post('/v1/auth/otp/request').send({ phone }).expect(202);
      await request(app.getHttpServer()).post('/v1/auth/otp/request').send({ phone }).expect(429);
    });
  });
});
