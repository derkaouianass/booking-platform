import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { DateTime, IANAZone } from 'luxon';
import { config } from '../../config.js';
import { DatabaseService, PG } from '../../shared/database/database.service.js';
import { IdentityService } from '../identity/identity.service.js';
import { CreateServiceDto, CreateStaffDto, CreateTenantDto, CreateTimeOffDto, WorkingHoursEntryDto } from './business.dto.js';

export interface Tenant { id: string; slug: string; name: string; timezone: string; currency: string; locale: string }
export interface Service { id: string; tenantId: string; name: string; durationMinutes: number; priceCents: number; active: boolean }
export interface Staff { id: string; tenantId: string; displayName: string; active: boolean; serviceIds: string[] }
export interface WorkingHours { weekday: number; start: string; end: string }

const RESERVED_SLUGS = new Set(['api', 'admin', 'app', 'auth', 'dashboard', 'login', 'signup', 'www', 'static', 'public']);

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
          `INSERT INTO business.tenants (slug, name, timezone) VALUES ($1, $2, $3)
           RETURNING id, slug, name, timezone, currency, locale`,
          [dto.slug, dto.name, timezone],
        );
        await this.identity.addMembership(c, ownerUserId, rows[0].id, 'owner');
        return rows[0] as Tenant;
      });
    } catch (e: any) {
      if (e.code === PG.UNIQUE_VIOLATION) throw new ConflictException('هذا الرابط مستخدم من قبل');
      throw e;
    }
  }

  async getTenantBySlug(slug: string): Promise<Tenant> {
    const [t] = await this.db.query<Tenant>(
      'SELECT id, slug, name, timezone, currency, locale FROM business.tenants WHERE slug = $1', [slug]);
    if (!t) throw new NotFoundException('المحل غير موجود');
    return t;
  }

  async getTenant(id: string): Promise<Tenant> {
    const [t] = await this.db.query<Tenant>(
      'SELECT id, slug, name, timezone, currency, locale FROM business.tenants WHERE id = $1', [id]);
    if (!t) throw new NotFoundException('المحل غير موجود');
    return t;
  }

  async assertOwner(userId: string, tenantId: string) {
    if ((await this.identity.roleIn(userId, tenantId)) !== 'owner') throw new ForbiddenException('غير مسموح');
  }

  // ---------- services ----------

  async createService(tenantId: string, dto: CreateServiceDto): Promise<Service> {
    const [s] = await this.db.query(
      `INSERT INTO business.services (tenant_id, name, duration_minutes, price_cents) VALUES ($1, $2, $3, $4)
       RETURNING id, tenant_id AS "tenantId", name, duration_minutes AS "durationMinutes", price_cents AS "priceCents", active`,
      [tenantId, dto.name, dto.durationMinutes, dto.priceCents]);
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
    return this.db.tx(async (c) => {
      if (dto.serviceIds.length) {
        const { rows } = await c.query(
          'SELECT count(*)::int AS n FROM business.services WHERE tenant_id = $1 AND id = ANY($2::uuid[])',
          [tenantId, dto.serviceIds]);
        if (rows[0].n !== dto.serviceIds.length) throw new BadRequestException('خدمة غير معروفة');
      }
      const { rows } = await c.query(
        `INSERT INTO business.staff (tenant_id, display_name) VALUES ($1, $2)
         RETURNING id, tenant_id AS "tenantId", display_name AS "displayName", active`,
        [tenantId, dto.displayName]);
      const staff = rows[0];
      for (const sid of dto.serviceIds) {
        await c.query('INSERT INTO business.staff_services (staff_id, service_id) VALUES ($1, $2)', [staff.id, sid]);
      }
      return { ...staff, serviceIds: dto.serviceIds };
    });
  }

  async listStaff(tenantId: string, opts: { serviceId?: string; onlyActive?: boolean } = {}): Promise<Staff[]> {
    return this.db.query(
      `SELECT s.id, s.tenant_id AS "tenantId", s.display_name AS "displayName", s.active,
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
    await this.db.tx(async (c) => {
      await c.query('DELETE FROM business.working_hours WHERE staff_id = $1', [staffId]);
      for (const e of entries) {
        await c.query(
          'INSERT INTO business.working_hours (staff_id, weekday, start_time, end_time) VALUES ($1, $2, $3, $4)',
          [staffId, e.weekday, e.start, e.end]);
      }
    });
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

  async getTimeOff(staffId: string, from: Date, to: Date): Promise<{ start: Date; end: Date }[]> {
    return this.db.query(
      `SELECT lower(period) AS start, upper(period) AS "end" FROM business.time_off
       WHERE staff_id = $1 AND period && tstzrange($2, $3, '[)')`, [staffId, from, to]);
  }
}
