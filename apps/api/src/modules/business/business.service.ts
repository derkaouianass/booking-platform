import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { DateTime, IANAZone } from 'luxon';
import { config } from '../../config.js';
import { DatabaseService, PG, Queryable } from '../../shared/database/database.service.js';
import { IdentityService, Role } from '../identity/identity.service.js';
import {
  CreateServiceDto, CreateStaffDto, CreateTenantDto, CreateTimeOffDto, UpdateServiceDto, UpdateStaffDto,
  UpdateTenantDto, WorkingHoursEntryDto,
} from './business.dto.js';
import { PlanLimitException, limitsOf } from './plans.js';

export interface Tenant { id: string; slug: string; name: string; timezone: string; currency: string; locale: string; plan: string }
export interface Service { id: string; tenantId: string; name: string; durationMinutes: number; priceCents: number; active: boolean }
export interface Staff {
  id: string; tenantId: string; displayName: string; active: boolean; serviceIds: string[];
  /** identity.users.id when this staff member can log in to the dashboard. */
  userId: string | null;
}
export interface WorkingHours { weekday: number; start: string; end: string }
export interface TimeOff { id: string; staffId: string; startsAt: string; endsAt: string; reason: string | null }

/** Who is calling, inside one shop. Staff members only see their own calendar. */
export interface Access { role: Role; tenantId: string; userId: string; staffId: string | null }

/** Words that can never be a shop link, because the web app uses them as pages. */
export const RESERVED_SLUGS = new Set([
  'api', 'admin', 'app', 'auth', 'dashboard', 'login', 'signup', 'www', 'static', 'public', 'help', 'support',
  'pricing', 'about', 'terms', 'privacy', 'icon', 'icons', 'manifest', '_next',
]);
const SLUG_RE = /^[a-z0-9](?:[a-z0-9-]{1,38}[a-z0-9])$/;

const TENANT_COLS = 'id, slug, name, timezone, currency, locale, plan';
/** Default hours for an owner who signs up: Monday to Saturday, 09:00-13:00 and 14:00-19:00. */
const DEFAULT_HOURS: WorkingHours[] = [1, 2, 3, 4, 5, 6].flatMap((weekday) => [
  { weekday, start: '09:00', end: '13:00' }, { weekday, start: '14:00', end: '19:00' },
]);

@Injectable()
export class BusinessService {
  constructor(private readonly db: DatabaseService, private readonly identity: IdentityService) {}

  // ---------- tenants ----------

  async createTenant(ownerUserId: string, dto: CreateTenantDto): Promise<Tenant> {
    const timezone = dto.timezone ?? config.defaultTimezone;
    if (!IANAZone.isValidZone(timezone)) throw new BadRequestException('منطقة زمنية غير صالحة');
    if (RESERVED_SLUGS.has(dto.slug)) throw new ConflictException('هذا الرابط محجوز');
    try {
      return await this.db.tx(async (c) => {
        const { rows } = await c.query(
          `INSERT INTO business.tenants (slug, name, timezone) VALUES ($1, $2, $3) RETURNING ${TENANT_COLS}`,
          [dto.slug, dto.name, timezone],
        );
        const tenant = rows[0] as Tenant;
        await this.identity.addMembership(c, ownerUserId, tenant.id, 'owner');
        if (dto.ownerDisplayName) {
          const { rows: [st] } = await c.query(
            `INSERT INTO business.staff (tenant_id, display_name, user_id) VALUES ($1, $2, $3) RETURNING id`,
            [tenant.id, dto.ownerDisplayName, ownerUserId]);
          await this.writeHours(c, st.id, DEFAULT_HOURS);
        }
        return tenant;
      });
    } catch (e: any) {
      if (e.code === PG.UNIQUE_VIOLATION) throw new ConflictException('هذا الرابط مستخدم من قبل');
      throw e;
    }
  }

  /** Signup form: tells the owner right away whether a link is free. */
  async slugStatus(slug: string): Promise<{ slug: string; available: boolean; reason?: 'invalid' | 'reserved' | 'taken' }> {
    if (!SLUG_RE.test(slug)) return { slug, available: false, reason: 'invalid' };
    if (RESERVED_SLUGS.has(slug)) return { slug, available: false, reason: 'reserved' };
    const rows = await this.db.query('SELECT 1 FROM business.tenants WHERE slug = $1', [slug]);
    return rows.length ? { slug, available: false, reason: 'taken' } : { slug, available: true };
  }

  async getTenantBySlug(slug: string): Promise<Tenant> {
    const [t] = await this.db.query<Tenant>(`SELECT ${TENANT_COLS} FROM business.tenants WHERE slug = $1`, [slug]);
    if (!t) throw new NotFoundException('المحل غير موجود');
    return t;
  }

  async getTenant(id: string): Promise<Tenant> {
    const [t] = await this.db.query<Tenant>(`SELECT ${TENANT_COLS} FROM business.tenants WHERE id = $1`, [id]);
    if (!t) throw new NotFoundException('المحل غير موجود');
    return t;
  }

  async getTenants(ids: string[]): Promise<Tenant[]> {
    if (!ids.length) return [];
    return this.db.query<Tenant>(`SELECT ${TENANT_COLS} FROM business.tenants WHERE id = ANY($1::uuid[])`, [ids]);
  }

  async updateTenant(id: string, dto: UpdateTenantDto): Promise<Tenant> {
    const [t] = await this.db.query<Tenant>(
      `UPDATE business.tenants SET name = coalesce($2, name) WHERE id = $1 RETURNING ${TENANT_COLS}`, [id, dto.name ?? null]);
    if (!t) throw new NotFoundException('المحل غير موجود');
    return t;
  }

  async assertOwner(userId: string, tenantId: string) {
    if ((await this.identity.roleIn(userId, tenantId)) !== 'owner') throw new ForbiddenException('غير مسموح');
  }

  /**
   * Owner or staff of this shop. A staff member must be linked to an active
   * staff row: removing them from the team removes their access.
   */
  async access(userId: string, tenantId: string): Promise<Access> {
    const role = await this.identity.roleIn(userId, tenantId);
    if (!role) throw new ForbiddenException('غير مسموح');
    const [row] = await this.db.query<{ id: string; active: boolean }>(
      'SELECT id, active FROM business.staff WHERE tenant_id = $1 AND user_id = $2', [tenantId, userId]);
    if (role === 'staff' && !row?.active) throw new ForbiddenException('غير مسموح');
    return { role, tenantId, userId, staffId: row?.active ? row.id : null };
  }

  /** Dashboard home: every shop the user can open. */
  async myShops(userId: string) {
    const memberships = await this.identity.memberships(userId);
    const tenants = new Map((await this.getTenants(memberships.map((m) => m.tenantId))).map((t) => [t.id, t]));
    return memberships.filter((m) => tenants.has(m.tenantId)).map((m) => ({ role: m.role, tenant: tenants.get(m.tenantId)! }));
  }

  // ---------- plan limits ----------

  /** What the plan allows and how much of it is used this month (calendar month in the shop's timezone). */
  async planUsage(tenant: Tenant, now = new Date()) {
    const limits = limitsOf(tenant.plan);
    const monthStart = DateTime.fromJSDate(now).setZone(tenant.timezone).startOf('month').toUTC().toJSDate();
    const [[staff], bookingsThisMonth] = await Promise.all([
      this.db.query<{ n: number }>('SELECT count(*)::int AS n FROM business.staff WHERE tenant_id = $1 AND active', [tenant.id]),
      this.countBookingsSince(this.db.pool, tenant.id, monthStart),
    ]);
    return { plan: tenant.plan, limits, usage: { activeStaff: staff.n, bookingsThisMonth } };
  }

  /**
   * Free-plan booking quota. Call it inside the booking transaction: it takes a
   * per-shop lock first, so 50 parallel requests cannot all slip under the limit.
   * NOTE: reads booking.bookings (like Availability). When Billing becomes its own
   * service this turns into a counter fed by BookingCreated events.
   */
  async assertBookingQuota(c: Queryable, tenant: Tenant, now = new Date()) {
    const max = limitsOf(tenant.plan).maxBookingsPerMonth;
    if (max === null) return;
    await c.query(`SELECT pg_advisory_xact_lock(hashtextextended('quota:' || $1, 0))`, [tenant.id]);
    const monthStart = DateTime.fromJSDate(now).setZone(tenant.timezone).startOf('month').toUTC().toJSDate();
    if ((await this.countBookingsSince(c, tenant.id, monthStart)) >= max) {
      throw new PlanLimitException('PLAN_LIMIT_BOOKINGS',
        'هذا المحل لا يستقبل حجوزات جديدة عبر الإنترنت هذا الشهر. اتصل بالمحل مباشرة.');
    }
  }

  private async countBookingsSince(q: Queryable, tenantId: string, since: Date): Promise<number> {
    const { rows } = await q.query(
      `SELECT count(*)::int AS n FROM booking.bookings
       WHERE tenant_id = $1 AND created_at >= $2 AND status <> 'cancelled'`, [tenantId, since]);
    return rows[0].n;
  }

  private async assertStaffSlot(c: Queryable, tenantId: string) {
    const { rows: [t] } = await c.query('SELECT plan FROM business.tenants WHERE id = $1 FOR UPDATE', [tenantId]);
    const max = limitsOf(t.plan).maxActiveStaff;
    if (max === null) return;
    const { rows: [n] } = await c.query('SELECT count(*)::int AS n FROM business.staff WHERE tenant_id = $1 AND active', [tenantId]);
    if (n.n >= max) {
      throw new PlanLimitException('PLAN_LIMIT_STAFF', 'الخطة المجانية تسمح بموظف واحد فقط. رقّ خطتك لإضافة فريق.');
    }
  }

  // ---------- services ----------

  async createService(tenantId: string, dto: CreateServiceDto): Promise<Service> {
    const [s] = await this.db.query(
      `INSERT INTO business.services (tenant_id, name, duration_minutes, price_cents) VALUES ($1, $2, $3, $4)
       RETURNING id, tenant_id AS "tenantId", name, duration_minutes AS "durationMinutes", price_cents AS "priceCents", active`,
      [tenantId, dto.name, dto.durationMinutes, dto.priceCents]);
    return s;
  }

  async updateService(tenantId: string, serviceId: string, dto: UpdateServiceDto): Promise<Service> {
    const [s] = await this.db.query<Service>(
      `UPDATE business.services SET
         name = coalesce($3, name), duration_minutes = coalesce($4, duration_minutes),
         price_cents = coalesce($5, price_cents), active = coalesce($6, active)
       WHERE tenant_id = $1 AND id = $2
       RETURNING id, tenant_id AS "tenantId", name, duration_minutes AS "durationMinutes", price_cents AS "priceCents", active`,
      [tenantId, serviceId, dto.name ?? null, dto.durationMinutes ?? null, dto.priceCents ?? null, dto.active ?? null]);
    if (!s) throw new NotFoundException('الخدمة غير موجودة');
    return s;
  }

  async listServices(tenantId: string, onlyActive = true): Promise<Service[]> {
    return this.db.query(
      `SELECT id, tenant_id AS "tenantId", name, duration_minutes AS "durationMinutes", price_cents AS "priceCents", active
       FROM business.services WHERE tenant_id = $1 AND ($2::bool = false OR active) ORDER BY created_at`,
      [tenantId, onlyActive]);
  }

  async getService(tenantId: string, serviceId: string): Promise<Service> {
    const [s] = await this.db.query<Service>(
      `SELECT id, tenant_id AS "tenantId", name, duration_minutes AS "durationMinutes", price_cents AS "priceCents", active
       FROM business.services WHERE tenant_id = $1 AND id = $2`, [tenantId, serviceId]);
    if (!s) throw new NotFoundException('الخدمة غير موجودة');
    return s;
  }

  // ---------- staff ----------

  async createStaff(tenantId: string, dto: CreateStaffDto): Promise<Staff> {
    try {
      return await this.db.tx(async (c) => {
        await this.assertStaffSlot(c, tenantId);
        await this.assertServices(c, tenantId, dto.serviceIds);
        const { rows } = await c.query(
          `INSERT INTO business.staff (tenant_id, display_name) VALUES ($1, $2)
           RETURNING id, tenant_id AS "tenantId", display_name AS "displayName", active`,
          [tenantId, dto.displayName]);
        const staff = rows[0];
        await this.writeStaffServices(c, staff.id, dto.serviceIds);
        const userId = dto.phone ? await this.linkLogin(c, tenantId, staff.id, null, dto.phone) : null;
        // New staff members start with the usual shop hours; the owner adjusts them.
        await this.writeHours(c, staff.id, DEFAULT_HOURS);
        return { ...staff, serviceIds: dto.serviceIds, userId };
      });
    } catch (e: any) {
      if (e.code === PG.UNIQUE_VIOLATION) throw new ConflictException('هذا الرقم مرتبط بموظف آخر في المحل');
      throw e;
    }
  }

  async updateStaff(tenantId: string, staffId: string, dto: UpdateStaffDto): Promise<Staff> {
    const current = await this.getStaff(tenantId, staffId);
    try {
      await this.db.tx(async (c) => {
        if (dto.active === true && !current.active) await this.assertStaffSlot(c, tenantId);
        await c.query(
          `UPDATE business.staff SET display_name = coalesce($3, display_name), active = coalesce($4, active)
           WHERE tenant_id = $1 AND id = $2`, [tenantId, staffId, dto.displayName ?? null, dto.active ?? null]);
        if (dto.serviceIds) {
          await this.assertServices(c, tenantId, dto.serviceIds);
          await c.query('DELETE FROM business.staff_services WHERE staff_id = $1', [staffId]);
          await this.writeStaffServices(c, staffId, dto.serviceIds);
        }
        if (dto.phone !== undefined) await this.linkLogin(c, tenantId, staffId, current.userId, dto.phone);
      });
    } catch (e: any) {
      if (e.code === PG.UNIQUE_VIOLATION) throw new ConflictException('هذا الرقم مرتبط بموظف آخر في المحل');
      throw e;
    }
    return this.getStaff(tenantId, staffId);
  }

  /** Staff list for the dashboard: adds working hours, and the login phone for the owner. */
  async listStaffDetailed(tenantId: string, withPhones: boolean) {
    const staff = await this.listStaff(tenantId, { onlyActive: false });
    const phones = withPhones ? await this.identity.phonesOf(staff.flatMap((s) => (s.userId ? [s.userId] : []))) : new Map();
    const hours = await this.db.query<WorkingHours & { staffId: string }>(
      `SELECT staff_id AS "staffId", weekday, to_char(start_time, 'HH24:MI') AS start, to_char(end_time, 'HH24:MI') AS "end"
       FROM business.working_hours WHERE staff_id = ANY($1::uuid[]) ORDER BY weekday, start_time`, [staff.map((s) => s.id)]);
    return staff.map((s) => ({
      ...s,
      phone: (s.userId && phones.get(s.userId)) ?? null,
      workingHours: hours.filter((h) => h.staffId === s.id).map(({ weekday, start, end }) => ({ weekday, start, end })),
    }));
  }

  private async assertServices(c: Queryable, tenantId: string, serviceIds: string[]) {
    if (!serviceIds.length) return;
    const { rows } = await c.query(
      'SELECT count(*)::int AS n FROM business.services WHERE tenant_id = $1 AND id = ANY($2::uuid[])', [tenantId, serviceIds]);
    if (rows[0].n !== serviceIds.length) throw new BadRequestException('خدمة غير معروفة');
  }

  private async writeStaffServices(c: Queryable, staffId: string, serviceIds: string[]) {
    for (const sid of serviceIds) {
      await c.query('INSERT INTO business.staff_services (staff_id, service_id) VALUES ($1, $2)', [staffId, sid]);
    }
  }

  /** Links (or unlinks, with an empty phone) the dashboard login of a staff member. */
  private async linkLogin(c: Queryable, tenantId: string, staffId: string, previousUserId: string | null, phone: string) {
    const next = phone.trim() ? await this.identity.ensureUser(c, phone) : null;
    if (previousUserId && previousUserId !== next?.userId) await this.identity.removeStaffMembership(c, previousUserId, tenantId);
    await c.query('UPDATE business.staff SET user_id = $2 WHERE id = $1', [staffId, next?.userId ?? null]);
    if (next) await this.identity.addStaffMembership(c, next.userId, tenantId);
    return next?.userId ?? null;
  }

  async listStaff(tenantId: string, opts: { serviceId?: string; onlyActive?: boolean } = {}): Promise<Staff[]> {
    return this.db.query(
      `SELECT s.id, s.tenant_id AS "tenantId", s.display_name AS "displayName", s.active, s.user_id AS "userId",
              coalesce(array_agg(ss.service_id) FILTER (WHERE ss.service_id IS NOT NULL), '{}') AS "serviceIds"
       FROM business.staff s LEFT JOIN business.staff_services ss ON ss.staff_id = s.id
       WHERE s.tenant_id = $1 AND ($2::bool = false OR s.active)
       GROUP BY s.id
       HAVING $3::uuid IS NULL OR $3::uuid = ANY(array_agg(ss.service_id))
       ORDER BY min(s.created_at)`,
      [tenantId, opts.onlyActive ?? true, opts.serviceId ?? null]);
  }

  async getStaff(tenantId: string, staffId: string): Promise<Staff> {
    const s = (await this.listStaff(tenantId, { onlyActive: false })).find((x) => x.id === staffId);
    if (!s) throw new NotFoundException('الموظف غير موجود');
    return s;
  }

  async setWorkingHours(tenantId: string, staffId: string, entries: WorkingHoursEntryDto[]) {
    await this.getStaff(tenantId, staffId);
    for (const e of entries) if (e.start >= e.end) throw new BadRequestException('وقت البداية يجب أن يسبق النهاية');
    const sorted = [...entries].sort((a, b) => a.weekday - b.weekday || a.start.localeCompare(b.start));
    for (let i = 1; i < sorted.length; i++) {
      if (sorted[i].weekday === sorted[i - 1].weekday && sorted[i].start < sorted[i - 1].end) {
        throw new BadRequestException('فترتان متداخلتان في نفس اليوم');
      }
    }
    await this.db.tx((c) => this.writeHours(c, staffId, entries));
  }

  private async writeHours(c: Queryable, staffId: string, entries: WorkingHours[]) {
    await c.query('DELETE FROM business.working_hours WHERE staff_id = $1', [staffId]);
    for (const e of entries) {
      await c.query(
        'INSERT INTO business.working_hours (staff_id, weekday, start_time, end_time) VALUES ($1, $2, $3, $4)',
        [staffId, e.weekday, e.start, e.end]);
    }
  }

  async getWorkingHours(staffId: string): Promise<WorkingHours[]> {
    return this.db.query(
      `SELECT weekday, to_char(start_time, 'HH24:MI') AS start, to_char(end_time, 'HH24:MI') AS "end"
       FROM business.working_hours WHERE staff_id = $1 ORDER BY weekday, start_time`, [staffId]);
  }

  async addTimeOff(tenantId: string, staffId: string, dto: CreateTimeOffDto) {
    await this.getStaff(tenantId, staffId);
    const start = DateTime.fromISO(dto.startsAt, { setZone: true });
    const end = DateTime.fromISO(dto.endsAt, { setZone: true });
    if (!(start < end)) throw new BadRequestException('فترة غير صالحة');
    const [row] = await this.db.query(
      `INSERT INTO business.time_off (staff_id, period, reason) VALUES ($1, tstzrange($2, $3, '[)'), $4) RETURNING id`,
      [staffId, start.toUTC().toISO(), end.toUTC().toISO(), dto.reason ?? null]);
    return row;
  }

  /** Time off of the shop (optionally one staff member) that ends after `from`. */
  async listTimeOff(tenantId: string, from: Date, staffId?: string): Promise<TimeOff[]> {
    return this.db.query(
      `SELECT t.id, t.staff_id AS "staffId", t.reason,
         to_char(lower(t.period) AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS "startsAt",
         to_char(upper(t.period) AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS "endsAt"
       FROM business.time_off t JOIN business.staff s ON s.id = t.staff_id
       WHERE s.tenant_id = $1 AND upper(t.period) > $2 AND ($3::uuid IS NULL OR t.staff_id = $3)
       ORDER BY lower(t.period)`, [tenantId, from, staffId ?? null]);
  }

  async deleteTimeOff(tenantId: string, id: string) {
    const rows = await this.db.query(
      `DELETE FROM business.time_off t USING business.staff s
       WHERE t.id = $2 AND s.id = t.staff_id AND s.tenant_id = $1 RETURNING t.id`, [tenantId, id]);
    if (!rows.length) throw new NotFoundException('العطلة غير موجودة');
  }

  async getTimeOff(staffId: string, from: Date, to: Date): Promise<{ start: Date; end: Date }[]> {
    return this.db.query(
      `SELECT lower(period) AS start, upper(period) AS "end" FROM business.time_off
       WHERE staff_id = $1 AND period && tstzrange($2, $3, '[)')`, [staffId, from, to]);
  }
}
