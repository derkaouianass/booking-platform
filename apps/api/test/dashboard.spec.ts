import { INestApplication } from '@nestjs/common';
import { DateTime } from 'luxon';
import { Pool } from 'pg';
import request from 'supertest';
import { CapturingOtpSender, casablanca, createApp, login, nextPhone, seedShop, setPlan, upcomingMonday } from './helpers.js';

/** Everything the shop-owner dashboard relies on. */
describe('Owner dashboard', () => {
  let app: INestApplication;
  let otp: CapturingOtpSender;
  let pool: Pool;
  const day = upcomingMonday();
  const http = () => request(app.getHttpServer());
  const bearer = (token: string) => ({ Authorization: `Bearer ${token}` });

  beforeAll(async () => {
    ({ app, otp } = await createApp());
    pool = new Pool({ connectionString: process.env.DATABASE_URL });
  });
  afterAll(async () => { await pool.end(); await app.close(); });

  /** A booking in the past cannot be made through the API: write it directly. */
  const insertPast = async (shop: Awaited<ReturnType<typeof seedShop>>, phone: string, daysAgo: number, status = 'confirmed', price = 5000) => {
    const start = DateTime.utc().minus({ days: daysAgo }).startOf('hour');
    const { rows } = await pool.query(
      `INSERT INTO booking.bookings (tenant_id, staff_id, service_id, customer_phone, customer_name, period, price_cents, status)
       VALUES ($1, $2, $3, $4, 'Karim', tstzrange($5, $6, '[)'), $7, $8) RETURNING id`,
      [shop.tenant.id, shop.staff[0].id, shop.service.id, phone, start.toISO(), start.plus({ minutes: 30 }).toISO(), price, status]);
    return rows[0].id as string;
  };

  const book = async (shop: Awaited<ReturnType<typeof seedShop>>, hhmm: string, phone = nextPhone(), name?: string) => {
    const customer = await login(app, otp, phone);
    return http().post(`/v1/public/tenants/${shop.slug}/bookings`).set(bearer(customer.token))
      .send({ serviceId: shop.service.id, startsAt: casablanca(day, hhmm), ...(name ? { customerName: name } : {}) });
  };

  describe('self-signup', () => {
    it('checks a link, creates the shop, and the owner becomes its first staff member with default hours', async () => {
      const owner = await login(app, otp);
      const slug = `salon-signup-${Date.now().toString(36)}`;
      expect((await http().get('/v1/public/slug-status').query({ slug })).body).toEqual({ slug, available: true });
      expect((await http().get('/v1/public/slug-status').query({ slug: 'dashboard' })).body.reason).toBe('reserved');
      expect((await http().get('/v1/public/slug-status').query({ slug: 'A b' })).body.reason).toBe('invalid');

      const me0 = await http().get('/v1/me').set(bearer(owner.token)).expect(200);
      expect(me0.body.shops).toEqual([]);

      const tenant = (await http().post('/v1/tenants').set(bearer(owner.token))
        .send({ slug, name: 'صالون كريم', ownerDisplayName: 'كريم' }).expect(201)).body;
      expect(tenant.plan).toBe('free');
      expect((await http().get('/v1/public/slug-status').query({ slug })).body.reason).toBe('taken');

      const me = await http().get('/v1/me').set(bearer(owner.token)).expect(200);
      expect(me.body.shops).toEqual([{ role: 'owner', tenant: expect.objectContaining({ id: tenant.id, slug }) }]);

      const info = (await http().get(`/v1/tenants/${tenant.id}`).set(bearer(owner.token)).expect(200)).body;
      expect(info.role).toBe('owner');
      expect(info.staffId).toBeTruthy();
      expect(info.plan).toMatchObject({ plan: 'free', limits: { maxActiveStaff: 1, maxBookingsPerMonth: 50 }, usage: { activeStaff: 1, bookingsThisMonth: 0 } });

      const staff = (await http().get(`/v1/tenants/${tenant.id}/staff`).set(bearer(owner.token)).expect(200)).body;
      expect(staff).toHaveLength(1);
      expect(staff[0]).toMatchObject({ displayName: 'كريم', phone: owner.phone, userId: owner.userId });
      expect(staff[0].workingHours).toContainEqual({ weekday: 1, start: '09:00', end: '13:00' });
      expect(staff[0].workingHours.some((h: any) => h.weekday === 7)).toBe(false);

      // The public page shows the "Book via" footer on the free plan.
      expect((await http().get(`/v1/public/tenants/${slug}`).expect(200)).body.tenant.showBranding).toBe(true);
    });

    it('another user cannot open the shop', async () => {
      const shop = await seedShop(app, otp);
      const stranger = await login(app, otp);
      await http().get(`/v1/tenants/${shop.tenant.id}`).set(bearer(stranger.token)).expect(403);
      await http().get(`/v1/tenants/${shop.tenant.id}/bookings`).query({ from: casablanca(day, '00:00'), to: casablanca(day, '23:00') })
        .set(bearer(stranger.token)).expect(403);
    });
  });

  describe('free plan limits', () => {
    it('allows one active staff member, more on the team plan', async () => {
      const shop = await seedShop(app, otp);
      const res = await http().post(`/v1/tenants/${shop.tenant.id}/staff`).set(shop.auth)
        .send({ displayName: 'Youssef', serviceIds: [shop.service.id] }).expect(403);
      expect(res.body.code).toBe('PLAN_LIMIT_STAFF');

      // Deactivating the only staff member frees the seat; reactivating them is then refused.
      await http().patch(`/v1/tenants/${shop.tenant.id}/staff/${shop.staff[0].id}`).set(shop.auth).send({ active: false }).expect(200);
      const yo = (await http().post(`/v1/tenants/${shop.tenant.id}/staff`).set(shop.auth)
        .send({ displayName: 'Youssef', serviceIds: [] }).expect(201)).body;
      expect((await http().patch(`/v1/tenants/${shop.tenant.id}/staff/${shop.staff[0].id}`).set(shop.auth)
        .send({ active: true }).expect(403)).body.code).toBe('PLAN_LIMIT_STAFF');

      await setPlan(app, shop.tenant.id, 'team');
      await http().patch(`/v1/tenants/${shop.tenant.id}/staff/${shop.staff[0].id}`).set(shop.auth).send({ active: true }).expect(200);
      expect(yo.id).toBeTruthy();
    });

    it('stops online bookings after 50 in the month; cancelled ones do not count', async () => {
      const shop = await seedShop(app, otp);
      // 49 bookings already this month (far ahead, so they never clash with the test slot), plus one cancelled.
      for (let i = 0; i < 50; i++) {
        const start = DateTime.utc().plus({ years: 3, hours: i });
        await pool.query(
          `INSERT INTO booking.bookings (tenant_id, staff_id, service_id, customer_phone, period, price_cents, status)
           VALUES ($1, $2, $3, '+212612345678', tstzrange($4, $5, '[)'), 0, $6)`,
          [shop.tenant.id, shop.staff[0].id, shop.service.id, start.toISO(), start.plus({ minutes: 30 }).toISO(), i === 0 ? 'cancelled' : 'confirmed']);
      }
      await (await book(shop, '09:00')).body;
      const usage = (await http().get(`/v1/tenants/${shop.tenant.id}`).set(shop.auth)).body.plan.usage;
      expect(usage.bookingsThisMonth).toBe(50);

      const refused = await book(shop, '10:00');
      expect(refused.status).toBe(403);
      expect(refused.body.code).toBe('PLAN_LIMIT_BOOKINGS');

      await setPlan(app, shop.tenant.id, 'pro');
      expect((await book(shop, '10:00')).status).toBe(201);
      expect((await http().get(`/v1/public/tenants/${shop.slug}`)).body.tenant.showBranding).toBe(false);
    });
  });

  describe('calendar actions', () => {
    it('the owner adds a booking for a customer who called', async () => {
      const shop = await seedShop(app, otp);
      const res = await http().post(`/v1/tenants/${shop.tenant.id}/bookings`).set(shop.auth)
        .send({ serviceId: shop.service.id, startsAt: casablanca(day, '11:00'), customerPhone: '0611223344', customerName: 'سعيد' })
        .expect(201);
      expect(res.body).toMatchObject({ source: 'business', customerPhone: '+212611223344', customerName: 'سعيد', status: 'confirmed' });

      // Same rules as online: the slot is taken now.
      const again = await http().post(`/v1/tenants/${shop.tenant.id}/bookings`).set(shop.auth)
        .send({ serviceId: shop.service.id, startsAt: casablanca(day, '11:00'), customerPhone: '0611223355' });
      expect(again.status).toBe(409);
    });

    it('reschedules a booking, re-plans its reminders, and refuses taken or closed times', async () => {
      const shop = await seedShop(app, otp);
      const b = (await book(shop, '09:00')).body;
      const other = (await book(shop, '10:00')).body;
      const reschedule = (id: string, startsAt: string) =>
        http().post(`/v1/tenants/${shop.tenant.id}/bookings/${id}/reschedule`).set(shop.auth).send({ startsAt });

      // Overlapping its own old time is fine (09:00 -> 09:15).
      const moved = await reschedule(b.id, casablanca(day, '09:15')).expect(200);
      expect(moved.body.startsAt).toBe(casablanca(day, '09:15').replace('.000', ''));
      expect(moved.body.id).toBe(b.id);

      expect((await reschedule(b.id, casablanca(day, '10:15'))).body.code).toBe('SLOT_TAKEN');
      await reschedule(b.id, casablanca(day, '15:00')).expect(400); // closed on Monday afternoon in seedShop

      const { rows } = await pool.query(
        `SELECT kind, send_at, status FROM notifications.scheduled_messages WHERE booking_id = $1 ORDER BY kind`, [b.id]);
      expect(rows.map((r) => r.status)).toEqual(['pending', 'pending']);
      const twoHour = rows.find((r) => r.kind === 'reminder_2h');
      expect(+twoHour.send_at).toBe(Date.parse(casablanca(day, '09:15')) - 2 * 3_600_000);

      await http().post(`/v1/tenants/${shop.tenant.id}/bookings/${other.id}/cancel`).set(shop.auth).expect(200);
      await reschedule(other.id, casablanca(day, '11:00')).expect(409);
    });

    it('marks attended / no-show only after the appointment time', async () => {
      const shop = await seedShop(app, otp);
      const future = (await book(shop, '09:00')).body;
      const status = (id: string, s: string) =>
        http().post(`/v1/tenants/${shop.tenant.id}/bookings/${id}/status`).set(shop.auth).send({ status: s });
      await status(future.id, 'no_show').expect(400);

      const past = await insertPast(shop, '+212699000001', 2);
      expect((await status(past, 'no_show').expect(200)).body.status).toBe('no_show');
      expect((await status(past, 'confirmed').expect(200)).body.status).toBe('confirmed');
      expect((await status(past, 'completed').expect(200)).body.status).toBe('completed');
      await status(past, 'cancelled').expect(400);
    });
  });

  describe('staff members', () => {
    it('log in with their phone, see only their own calendar, and lose access when removed', async () => {
      const shop = await seedShop(app, otp, ['Amine', 'Youssef']);
      const staffPhone = nextPhone();
      const patched = await http().patch(`/v1/tenants/${shop.tenant.id}/staff/${shop.staff[1].id}`).set(shop.auth)
        .send({ phone: staffPhone }).expect(200);
      expect(patched.body.userId).toBeTruthy();

      // Two bookings, one per staff member.
      const customer = await login(app, otp);
      for (const s of shop.staff) {
        await http().post(`/v1/public/tenants/${shop.slug}/bookings`).set(bearer(customer.token))
          .send({ serviceId: shop.service.id, staffId: s.id, startsAt: casablanca(day, '09:00') }).expect(201);
      }

      const youssef = await login(app, otp, staffPhone);
      const me = (await http().get('/v1/me').set(bearer(youssef.token)).expect(200)).body;
      expect(me.shops).toEqual([{ role: 'staff', tenant: expect.objectContaining({ id: shop.tenant.id }) }]);
      const info = (await http().get(`/v1/tenants/${shop.tenant.id}`).set(bearer(youssef.token)).expect(200)).body;
      expect(info).toMatchObject({ role: 'staff', staffId: shop.staff[1].id });

      const range = { from: casablanca(day, '00:00'), to: casablanca(day, '23:00') };
      const mine = (await http().get(`/v1/tenants/${shop.tenant.id}/bookings`).query(range).set(bearer(youssef.token)).expect(200)).body;
      expect(mine).toHaveLength(1);
      expect(mine[0].staffId).toBe(shop.staff[1].id);
      const all = (await http().get(`/v1/tenants/${shop.tenant.id}/bookings`).query(range).set(shop.auth).expect(200)).body;
      expect(all).toHaveLength(2);

      // Not the colleague's booking, not the owner pages.
      const amines = all.find((b: any) => b.staffId === shop.staff[0].id);
      await http().post(`/v1/tenants/${shop.tenant.id}/bookings/${amines.id}/cancel`).set(bearer(youssef.token)).expect(404);
      await http().get(`/v1/tenants/${shop.tenant.id}/customers`).set(bearer(youssef.token)).expect(403);
      await http().get(`/v1/tenants/${shop.tenant.id}/stats`).query({ from: day, to: day }).set(bearer(youssef.token)).expect(403);
      await http().patch(`/v1/tenants/${shop.tenant.id}/services/${shop.service.id}`).set(bearer(youssef.token))
        .send({ priceCents: 1 }).expect(403);
      // Staff see colleagues without their phone numbers.
      const team = (await http().get(`/v1/tenants/${shop.tenant.id}/staff`).set(bearer(youssef.token)).expect(200)).body;
      expect(team.every((s: any) => s.phone === null)).toBe(true);

      await http().patch(`/v1/tenants/${shop.tenant.id}/staff/${shop.staff[1].id}`).set(shop.auth).send({ phone: '' }).expect(200);
      await http().get(`/v1/tenants/${shop.tenant.id}`).set(bearer(youssef.token)).expect(403);
    });

    it('the owner can be linked as staff without being downgraded', async () => {
      const shop = await seedShop(app, otp);
      await http().patch(`/v1/tenants/${shop.tenant.id}/staff/${shop.staff[0].id}`).set(shop.auth)
        .send({ phone: shop.owner.phone }).expect(200);
      const info = (await http().get(`/v1/tenants/${shop.tenant.id}`).set(shop.auth).expect(200)).body;
      expect(info).toMatchObject({ role: 'owner', staffId: shop.staff[0].id });
    });
  });

  describe('services, hours and time off', () => {
    it('edits a service and hides it from the booking page', async () => {
      const shop = await seedShop(app, otp);
      const url = `/v1/tenants/${shop.tenant.id}/services/${shop.service.id}`;
      const s = (await http().patch(url).set(shop.auth).send({ name: 'حلاقة عادية', priceCents: 6000, durationMinutes: 40 }).expect(200)).body;
      expect(s).toMatchObject({ name: 'حلاقة عادية', priceCents: 6000, durationMinutes: 40, active: true });
      await http().patch(url).set(shop.auth).send({ active: false }).expect(200);
      expect((await http().get(`/v1/public/tenants/${shop.slug}`)).body.services).toEqual([]);
      expect((await http().get(`/v1/tenants/${shop.tenant.id}/services`).set(shop.auth)).body).toHaveLength(1);
    });

    it('refuses overlapping working hours on the same day', async () => {
      const shop = await seedShop(app, otp);
      await http().put(`/v1/tenants/${shop.tenant.id}/staff/${shop.staff[0].id}/working-hours`).set(shop.auth)
        .send({ entries: [{ weekday: 2, start: '09:00', end: '13:00' }, { weekday: 2, start: '12:00', end: '18:00' }] }).expect(400);
    });

    it('lists and deletes time off', async () => {
      const shop = await seedShop(app, otp);
      const base = `/v1/tenants/${shop.tenant.id}`;
      const created = (await http().post(`${base}/staff/${shop.staff[0].id}/time-off`).set(shop.auth)
        .send({ startsAt: casablanca(day, '00:00'), endsAt: casablanca(day, '23:59'), reason: 'عطلة' }).expect(201)).body;
      const list = (await http().get(`${base}/time-off`).set(shop.auth).expect(200)).body;
      expect(list).toEqual([expect.objectContaining({ id: created.id, staffId: shop.staff[0].id, reason: 'عطلة' })]);
      expect((await http().get(`/v1/public/tenants/${shop.slug}/availability`).query({ serviceId: shop.service.id, date: day })).body.slots).toEqual([]);
      await http().delete(`${base}/time-off/${created.id}`).set(shop.auth).expect(204);
      expect((await http().get(`${base}/time-off`).set(shop.auth)).body).toEqual([]);
    });
  });

  describe('customers and stats', () => {
    it('groups bookings by customer, searchable by phone or name', async () => {
      const shop = await seedShop(app, otp);
      await insertPast(shop, '+212677000001', 10, 'completed');
      await insertPast(shop, '+212677000001', 5, 'no_show');
      await insertPast(shop, '+212677000002', 3, 'completed', 7000);
      await pool.query(`UPDATE booking.bookings SET customer_name = 'Nadia' WHERE customer_phone = '+212677000002' AND tenant_id = $1`, [shop.tenant.id]);

      const all = (await http().get(`/v1/tenants/${shop.tenant.id}/customers`).set(shop.auth).expect(200)).body;
      expect(all).toHaveLength(2);
      expect(all[0]).toMatchObject({ phone: '+212677000002', name: 'Nadia', bookings: 1, spentCents: 7000 });
      expect(all[1]).toMatchObject({ phone: '+212677000001', name: 'Karim', bookings: 2, completed: 1, noShows: 1, spentCents: 5000 });

      const byPhone = (await http().get(`/v1/tenants/${shop.tenant.id}/customers`).query({ q: '0677 000001' }).set(shop.auth)).body;
      expect(byPhone.map((c: any) => c.phone)).toEqual(['+212677000001']);
      const byName = (await http().get(`/v1/tenants/${shop.tenant.id}/customers`).query({ q: 'nad' }).set(shop.auth)).body;
      expect(byName.map((c: any) => c.phone)).toEqual(['+212677000002']);

      const history = (await http().get(`/v1/tenants/${shop.tenant.id}/customers/0677000001/bookings`).set(shop.auth).expect(200)).body;
      expect(history.map((b: any) => b.status)).toEqual(['no_show', 'completed']);
    });

    it('counts bookings, no-show rate and estimated revenue', async () => {
      const shop = await seedShop(app, otp);
      await insertPast(shop, '+212688000001', 3, 'completed', 5000);
      await insertPast(shop, '+212688000002', 2, 'no_show', 5000);
      await insertPast(shop, '+212688000003', 1, 'confirmed', 7000); // passed, not marked: counted as attended
      await insertPast(shop, '+212688000004', 4, 'cancelled', 9000);
      const today = DateTime.now().setZone('Africa/Casablanca');
      const stats = (await http().get(`/v1/tenants/${shop.tenant.id}/stats`).set(shop.auth)
        .query({ from: today.minus({ days: 6 }).toISODate(), to: today.toISODate() }).expect(200)).body;
      expect(stats).toMatchObject({
        bookings: 3, completed: 1, noShows: 1, cancelled: 1, unmarked: 1, upcoming: 0,
        revenueCents: 12000, newCustomers: 3, online: 3, byBusiness: 0,
      });
      expect(stats.noShowRate).toBeCloseTo(1 / 3, 3);
      expect(stats.byDay).toHaveLength(7);
      expect(stats.byDay.reduce((n: number, d: any) => n + d.bookings, 0)).toBe(3);
      expect(stats.byService).toEqual([{ serviceId: shop.service.id, bookings: 3, revenueCents: 12000 }]);
    });
  });
});
