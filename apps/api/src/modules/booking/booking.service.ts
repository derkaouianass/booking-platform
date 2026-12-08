import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { randomUUID } from 'crypto';
import { DateTime } from 'luxon';
import { DatabaseService, PG } from '../../shared/database/database.service.js';
import { BookingSnapshot } from '../../shared/events/events.js';
import { AvailabilityService } from '../availability/availability.service.js';
import { BusinessService, Service, Staff, Tenant } from '../business/business.service.js';
import { BookingOutbox } from './booking-outbox.js';

export interface Booking {
  id: string; tenantId: string; staffId: string; serviceId: string;
  customerPhone: string; customerName: string | null;
  startsAt: string; endsAt: string; priceCents: number; status: string;
}

export class SlotTakenException extends ConflictException {
  constructor() { super({ code: 'SLOT_TAKEN', message: 'هذا الموعد لم يعد متاحا، اختر وقتا آخر' }); }
}

const SELECT = `SELECT id, tenant_id AS "tenantId", staff_id AS "staffId", service_id AS "serviceId",
  customer_phone AS "customerPhone", customer_name AS "customerName",
  to_char(lower(period) AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS "startsAt",
  to_char(upper(period) AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS "endsAt",
  price_cents AS "priceCents", status FROM booking.bookings`;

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
  }): Promise<Booking> {
    const { tenant } = input;
    const service = await this.business.getService(tenant.id, input.serviceId);
    if (!service.active) throw new BadRequestException('الخدمة غير متاحة');

    const startDt = DateTime.fromISO(input.startsAt, { setZone: true });
    if (!startDt.isValid || !/([zZ]|[+-]\d\d:?\d\d)$/.test(input.startsAt)) {
      throw new BadRequestException('startsAt يجب أن يكون وقتا مطلقا بصيغة ISO-8601 مع المنطقة (مثل 2026-12-10T09:00:00Z)');
    }
    const start = startDt.toUTC().toJSDate();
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
          await c.query(`SELECT pg_advisory_xact_lock(hashtextextended($1, 0))`, [staff.id]);
          const { rows: [b] } = await c.query<Booking>(
            `WITH ins AS (
               INSERT INTO booking.bookings (tenant_id, staff_id, service_id, customer_phone, customer_name, period, price_cents)
               VALUES ($1, $2, $3, $4, $5, tstzrange($6, $7, '[)'), $8) RETURNING *)
             ${SELECT.replace('FROM booking.bookings', 'FROM ins')}`,
            [tenant.id, staff.id, service.id, input.customerPhone, input.customerName ?? null,
             start.toISOString(), end.toISOString(), service.priceCents]);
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

  /** Owner calendar: bookings overlapping [from, to). */
  async listForTenant(tenantId: string, from: Date, to: Date): Promise<Booking[]> {
    return this.db.query(`${SELECT} WHERE tenant_id = $1 AND period && tstzrange($2, $3, '[)') ORDER BY lower(period)`,
      [tenantId, from, to]);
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
