import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { randomUUID } from 'crypto';
import { DateTime } from 'luxon';
import { DatabaseService, PG } from '../../shared/database/database.service.js';
import { BookingSnapshot } from '../../shared/events/events.js';
import { AvailabilityService } from '../availability/availability.service.js';
import { BusinessService, Service, Staff, Tenant } from '../business/business.service.js';
import { BookingOutbox } from './booking-outbox.js';

export type BookingStatus = 'confirmed' | 'cancelled' | 'completed' | 'no_show';
export interface Booking {
  id: string; tenantId: string; staffId: string; serviceId: string;
  customerPhone: string; customerName: string | null;
  startsAt: string; endsAt: string; priceCents: number; status: BookingStatus;
  source: 'online' | 'business'; createdAt: string;
}

export interface Customer {
  phone: string; name: string | null;
  bookings: number; completed: number; noShows: number; cancelled: number;
  firstBookingAt: string; lastVisitAt: string | null; nextBookingAt: string | null; spentCents: number;
}

export class SlotTakenException extends ConflictException {
  constructor() { super({ code: 'SLOT_TAKEN', message: 'هذا الموعد لم يعد متاحا، اختر وقتا آخر' }); }
}

const SELECT = `SELECT id, tenant_id AS "tenantId", staff_id AS "staffId", service_id AS "serviceId",
  customer_phone AS "customerPhone", customer_name AS "customerName",
  to_char(lower(period) AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS "startsAt",
  to_char(upper(period) AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS "endsAt",
  price_cents AS "priceCents", status, source,
  to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS "createdAt" FROM booking.bookings`;

const isoOrNull = (d: Date | null) => (d ? d.toISOString() : null);

@Injectable()
export class BookingService {
  constructor(
    private readonly db: DatabaseService,
    private readonly business: BusinessService,
    private readonly availability: AvailabilityService,
    private readonly outbox: BookingOutbox,
  ) {}

  async create(input: {
    tenant: Tenant; serviceId: string; staffId?: string; startsAt: string;
    customerPhone: string; customerName?: string; now?: Date;
    /** 'business' when the shop adds a booking from the dashboard (phone call, walk-in). */
    source?: 'online' | 'business';
  }): Promise<Booking> {
    const { tenant } = input;
    const service = await this.business.getService(tenant.id, input.serviceId);
    if (!service.active) throw new BadRequestException('الخدمة غير متاحة');

    const start = parseInstant(input.startsAt);
    const end = new Date(+start + service.durationMinutes * 60_000);
    if (start <= (input.now ?? new Date())) throw new BadRequestException('لا يمكن الحجز في وقت مضى');

    let candidates = await this.business.listStaff(tenant.id, { serviceId: service.id });
    if (input.staffId) {
      candidates = candidates.filter((s) => s.id === input.staffId);
      if (!candidates.length) throw new BadRequestException('هذا الموظف لا يقدم هذه الخدمة');
    }

    // Try each eligible staff member; the DB constraint decides who is really free.
    let scheduleFit = false;
    for (const staff of candidates) {
      if (!(await this.availability.fitsSchedule(tenant, staff, start, end))) continue;
      scheduleFit = true;
      try {
        // Booking and its event commit together (transactional outbox).
        const row = await this.db.tx(async (c) => {
          // Serialize writers per staff member. Without this, two transactions racing for the
          // same slot can each wait on the other's uncommitted row (exclusion constraint) and
          // Postgres aborts one with a deadlock (40P01) instead of a clean 23P01.
          await this.business.assertBookingQuota(c, tenant, input.now);
          await c.query(`SELECT pg_advisory_xact_lock(hashtextextended($1, 0))`, [staff.id]);
          const { rows: [b] } = await c.query<Booking>(
            `WITH ins AS (
               INSERT INTO booking.bookings (tenant_id, staff_id, service_id, customer_phone, customer_name, period, price_cents, source)
               VALUES ($1, $2, $3, $4, $5, tstzrange($6, $7, '[)'), $8, $9) RETURNING *)
             ${SELECT.replace('FROM booking.bookings', 'FROM ins')}`,
            [tenant.id, staff.id, service.id, input.customerPhone, input.customerName ?? null,
             start.toISOString(), end.toISOString(), service.priceCents, input.source ?? 'online']);
          await this.outbox.enqueue(c, {
            id: randomUUID(), type: 'BookingCreated', occurredAt: new Date().toISOString(),
            tenantId: tenant.id, payload: this.snapshot(b, tenant, service, staff),
          });
          return b;
        });
        await this.outbox.relaySoon();
        return row;
      } catch (e: any) {
        if (e.code === PG.EXCLUSION_VIOLATION) continue; // taken: try next staff member
        throw e;
      }
    }
    if (!scheduleFit) throw new BadRequestException('الوقت خارج ساعات العمل');
    throw new SlotTakenException();
  }

  async get(id: string): Promise<Booking> {
    const [b] = await this.db.query<Booking>(`${SELECT} WHERE id = $1`, [id]);
    if (!b) throw new NotFoundException('الحجز غير موجود');
    return b;
  }

  async cancel(id: string, by: { customerPhone?: string; tenantId?: string }): Promise<Booking> {
    const existing = await this.get(id);
    if (by.customerPhone && existing.customerPhone !== by.customerPhone) throw new ForbiddenException('غير مسموح');
    if (by.tenantId && existing.tenantId !== by.tenantId) throw new NotFoundException('الحجز غير موجود');
    const tenant = await this.business.getTenant(existing.tenantId);
    const [service, staff] = await Promise.all([
      this.business.getService(tenant.id, existing.serviceId),
      this.business.getStaff(tenant.id, existing.staffId),
    ]);
    const row = await this.db.tx(async (c) => {
      const { rows: [b] } = await c.query<Booking>(
        `WITH upd AS (
           UPDATE booking.bookings SET status = 'cancelled', cancelled_at = now()
           WHERE id = $1 AND status = 'confirmed' RETURNING *)
         ${SELECT.replace('FROM booking.bookings', 'FROM upd')}`, [id]);
      if (!b) throw new ConflictException('لا يمكن إلغاء هذا الحجز');
      await this.outbox.enqueue(c, {
        id: randomUUID(), type: 'BookingCancelled', occurredAt: new Date().toISOString(), tenantId: tenant.id,
        payload: { ...this.snapshot(b, tenant, service, staff), cancelledBy: by.customerPhone ? 'customer' : 'business' },
      });
      return b;
    });
    await this.outbox.relaySoon();
    return row;
  }

  /** Dashboard calendar: bookings overlapping [from, to), optionally of one staff member. */
  async listForTenant(tenantId: string, from: Date, to: Date, staffId?: string): Promise<Booking[]> {
    return this.db.query(
      `${SELECT} WHERE tenant_id = $1 AND period && tstzrange($2, $3, '[)') AND ($4::uuid IS NULL OR staff_id = $4)
       ORDER BY lower(period)`,
      [tenantId, from, to, staffId ?? null]);
  }

  /**
   * Moves a confirmed booking to another time and/or staff member. Same rules
   * as a new booking: inside working hours, not in the past, and the exclusion
   * constraint decides whether the new slot is free. The duration is kept.
   */
  async reschedule(tenantId: string, id: string, to: { startsAt: string; staffId?: string }, now = new Date()): Promise<Booking> {
    const existing = await this.get(id);
    if (existing.tenantId !== tenantId) throw new NotFoundException('الحجز غير موجود');
    if (existing.status !== 'confirmed') throw new ConflictException('لا يمكن تغيير موعد هذا الحجز');
    const tenant = await this.business.getTenant(tenantId);
    const service = await this.business.getService(tenantId, existing.serviceId);
    const start = parseInstant(to.startsAt);
    if (start <= now) throw new BadRequestException('لا يمكن الحجز في وقت مضى');
    const end = new Date(+start + (Date.parse(existing.endsAt) - Date.parse(existing.startsAt)));

    const staffId = to.staffId ?? existing.staffId;
    const staff = (await this.business.listStaff(tenantId, { serviceId: service.id })).find((s) => s.id === staffId);
    if (!staff) throw new BadRequestException('هذا الموظف لا يقدم هذه الخدمة');
    if (!(await this.availability.fitsSchedule(tenant, staff, start, end))) throw new BadRequestException('الوقت خارج ساعات العمل');

    try {
      const row = await this.db.tx(async (c) => {
        await c.query(`SELECT pg_advisory_xact_lock(hashtextextended($1, 0))`, [staff.id]);
        const { rows: [b] } = await c.query<Booking>(
          `WITH upd AS (
             UPDATE booking.bookings SET staff_id = $2, period = tstzrange($3, $4, '[)'), updated_at = now()
             WHERE id = $1 AND status = 'confirmed' RETURNING *)
           ${SELECT.replace('FROM booking.bookings', 'FROM upd')}`,
          [id, staff.id, start.toISOString(), end.toISOString()]);
        if (!b) throw new ConflictException('لا يمكن تغيير موعد هذا الحجز');
        await this.outbox.enqueue(c, {
          id: randomUUID(), type: 'BookingRescheduled', occurredAt: new Date().toISOString(), tenantId,
          payload: { ...this.snapshot(b, tenant, service, staff), previousStartsAt: existing.startsAt },
        });
        return b;
      });
      await this.outbox.relaySoon();
      return row;
    } catch (e: any) {
      if (e.code === PG.EXCLUSION_VIOLATION) throw new SlotTakenException();
      throw e;
    }
  }

  /**
   * After the appointment: did the customer come? Feeds the no-show rate.
   * 'confirmed' undoes a mark made by mistake.
   */
  async setStatus(tenantId: string, id: string, status: 'completed' | 'no_show' | 'confirmed', now = new Date()): Promise<Booking> {
    const existing = await this.get(id);
    if (existing.tenantId !== tenantId) throw new NotFoundException('الحجز غير موجود');
    if (existing.status === 'cancelled') throw new ConflictException('الحجز ملغى');
    if (status !== 'confirmed' && Date.parse(existing.startsAt) > +now) {
      throw new BadRequestException('لا يمكن تسجيل الحضور أو الغياب قبل وقت الموعد');
    }
    const [b] = await this.db.query<Booking>(
      `WITH upd AS (
         UPDATE booking.bookings SET status = $2::booking.booking_status, updated_at = now()
         WHERE id = $1 AND status <> 'cancelled' RETURNING *)
       ${SELECT.replace('FROM booking.bookings', 'FROM upd')}`, [id, status]);
    if (!b) throw new ConflictException('الحجز ملغى');
    return b;
  }

  /** One row per phone number that booked at this shop, most recent first. */
  async customers(tenantId: string, search = '', now = new Date()): Promise<Customer[]> {
    const q = search.trim();
    // "0612 34" and "+212 612..." both find +212612345678: match on the national digits.
    let digits = q.replace(/\D/g, '');
    if (digits.startsWith('00')) digits = digits.slice(2);
    if (digits.startsWith('212')) digits = digits.slice(3);
    if (digits.startsWith('0')) digits = digits.slice(1);
    const rows = await this.db.query(
      `SELECT customer_phone AS phone,
         (array_agg(customer_name ORDER BY created_at DESC) FILTER (WHERE customer_name IS NOT NULL))[1] AS name,
         count(*) FILTER (WHERE status <> 'cancelled')::int AS bookings,
         count(*) FILTER (WHERE status = 'completed')::int AS completed,
         count(*) FILTER (WHERE status = 'no_show')::int AS "noShows",
         count(*) FILTER (WHERE status = 'cancelled')::int AS cancelled,
         min(lower(period)) AS "firstBookingAt",
         max(lower(period)) FILTER (WHERE status IN ('completed', 'confirmed') AND lower(period) <= $2) AS "lastVisitAt",
         min(lower(period)) FILTER (WHERE status = 'confirmed' AND lower(period) > $2) AS "nextBookingAt",
         coalesce(sum(price_cents) FILTER (WHERE status = 'completed' OR (status = 'confirmed' AND lower(period) <= $2)), 0)::int AS "spentCents"
       FROM booking.bookings
       WHERE tenant_id = $1
       GROUP BY customer_phone
       HAVING $3 = '' OR ($4 <> '' AND customer_phone LIKE '%' || $4 || '%')
         OR bool_or(customer_name ILIKE '%' || $3 || '%')
       ORDER BY max(lower(period)) DESC
       LIMIT 500`,
      [tenantId, now, q, digits]);
    return rows.map((r) => ({
      ...r, firstBookingAt: r.firstBookingAt.toISOString(),
      lastVisitAt: isoOrNull(r.lastVisitAt), nextBookingAt: isoOrNull(r.nextBookingAt),
    }));
  }

  /** History of one customer at this shop, newest first. */
  async customerBookings(tenantId: string, phone: string): Promise<Booking[]> {
    return this.db.query(`${SELECT} WHERE tenant_id = $1 AND customer_phone = $2 ORDER BY lower(period) DESC LIMIT 200`,
      [tenantId, phone]);
  }

  private snapshot(b: Booking, tenant: Tenant, service: Service, staff: Pick<Staff, 'displayName'>): BookingSnapshot {
    return {
      bookingId: b.id, staffId: b.staffId, serviceId: b.serviceId,
      customerPhone: b.customerPhone, customerName: b.customerName,
      startsAt: b.startsAt, endsAt: b.endsAt, timezone: tenant.timezone,
      tenantName: tenant.name, tenantSlug: tenant.slug, locale: tenant.locale,
      serviceName: service.name, staffName: staff.displayName,
    };
  }
}

/** Absolute ISO-8601 instant with its offset, e.g. 2026-12-10T09:00:00Z. */
function parseInstant(value: string): Date {
  const dt = DateTime.fromISO(String(value ?? ''), { setZone: true });
  if (!dt.isValid || !/([zZ]|[+-]\d\d:?\d\d)$/.test(value)) {
    throw new BadRequestException('startsAt يجب أن يكون وقتا مطلقا بصيغة ISO-8601 مع المنطقة (مثل 2026-12-10T09:00:00Z)');
  }
  return dt.toUTC().toJSDate();
}
