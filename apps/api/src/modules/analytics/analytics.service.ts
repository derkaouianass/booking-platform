import { BadRequestException, Injectable } from '@nestjs/common';
import { DateTime } from 'luxon';
import { DatabaseService } from '../../shared/database/database.service.js';
import { Tenant } from '../business/business.service.js';

export interface Stats {
  from: string; to: string; timezone: string;
  /** Not cancelled. */
  bookings: number;
  completed: number; noShows: number; cancelled: number;
  /** Confirmed and still ahead. */
  upcoming: number;
  /** Confirmed, already passed, not marked yet: counted as attended in the revenue. */
  unmarked: number;
  /** noShows / past bookings (not cancelled). null when nothing has happened yet. */
  noShowRate: number | null;
  /** Prices of bookings that were not cancelled and where the customer did not miss it. Estimate: payment is not tracked. */
  revenueCents: number;
  newCustomers: number;
  online: number; byBusiness: number;
  byDay: { date: string; bookings: number; revenueCents: number }[];
  byService: { serviceId: string; bookings: number; revenueCents: number }[];
  byStaff: { staffId: string; bookings: number; revenueCents: number }[];
}

/**
 * Analytics module: occupancy, revenue and no-show reports for the dashboard.
 * NOTE: reads booking.bookings directly (read-only), like Availability. When
 * Analytics becomes its own service, it keeps its own tables fed by the
 * BookingCreated / BookingCancelled / BookingRescheduled events.
 */
@Injectable()
export class AnalyticsService {
  constructor(private readonly db: DatabaseService) {}

  /** Bookings whose appointment starts in [from, to) local dates (inclusive "to" date), in the shop's timezone. */
  async stats(tenant: Tenant, fromDate: string, toDate: string, now = new Date()): Promise<Stats> {
    const tz = tenant.timezone;
    const from = DateTime.fromISO(fromDate, { zone: tz });
    const toExcl = DateTime.fromISO(toDate, { zone: tz }).plus({ days: 1 });
    if (!from.isValid || !toExcl.isValid || from >= toExcl) throw new BadRequestException('from/to غير صالحين');
    if (toExcl.diff(from, 'days').days > 366) throw new BadRequestException('الفترة طويلة جدا');
    const range = [tenant.id, from.toUTC().toJSDate(), toExcl.toUTC().toJSDate()];
    const args = [...range, now];
    const RANGE = `tenant_id = $1 AND lower(period) >= $2 AND lower(period) < $3`;
    const EARNED = `status IN ('completed', 'confirmed')`;

    const [[totals], byDay, byService, byStaff, [fresh]] = await Promise.all([
      this.db.query(
        `SELECT count(*) FILTER (WHERE status <> 'cancelled')::int AS bookings,
           count(*) FILTER (WHERE status = 'completed')::int AS completed,
           count(*) FILTER (WHERE status = 'no_show')::int AS "noShows",
           count(*) FILTER (WHERE status = 'cancelled')::int AS cancelled,
           count(*) FILTER (WHERE status = 'confirmed' AND lower(period) > $4)::int AS upcoming,
           count(*) FILTER (WHERE status = 'confirmed' AND lower(period) <= $4)::int AS unmarked,
           count(*) FILTER (WHERE status <> 'cancelled' AND lower(period) <= $4)::int AS past,
           coalesce(sum(price_cents) FILTER (WHERE ${EARNED}), 0)::int AS "revenueCents",
           count(*) FILTER (WHERE status <> 'cancelled' AND source = 'online')::int AS online,
           count(*) FILTER (WHERE status <> 'cancelled' AND source = 'business')::int AS "byBusiness"
         FROM booking.bookings WHERE ${RANGE}`, args),
      this.db.query(
        `SELECT to_char(lower(period) AT TIME ZONE $4, 'YYYY-MM-DD') AS date,
           count(*) FILTER (WHERE status <> 'cancelled')::int AS bookings,
           coalesce(sum(price_cents) FILTER (WHERE ${EARNED}), 0)::int AS "revenueCents"
         FROM booking.bookings WHERE ${RANGE} GROUP BY 1 ORDER BY 1`, [...range, tz]),
      this.db.query(
        `SELECT service_id AS "serviceId", count(*)::int AS bookings,
           coalesce(sum(price_cents) FILTER (WHERE ${EARNED}), 0)::int AS "revenueCents"
         FROM booking.bookings WHERE ${RANGE} AND status <> 'cancelled'
         GROUP BY 1 ORDER BY 2 DESC`, range),
      this.db.query(
        `SELECT staff_id AS "staffId", count(*)::int AS bookings,
           coalesce(sum(price_cents) FILTER (WHERE ${EARNED}), 0)::int AS "revenueCents"
         FROM booking.bookings WHERE ${RANGE} AND status <> 'cancelled'
         GROUP BY 1 ORDER BY 2 DESC`, range),
      // A customer is "new" when their very first booking at this shop falls in the range.
      this.db.query(
        `SELECT count(*)::int AS n FROM (
           SELECT customer_phone, min(lower(period)) AS first FROM booking.bookings
           WHERE tenant_id = $1 AND status <> 'cancelled' GROUP BY 1) f
         WHERE f.first >= $2 AND f.first < $3`, range),
    ]);

    // Every day of the range, also the empty ones, so the chart has no gaps.
    const days: Stats['byDay'] = [];
    const seen = new Map(byDay.map((d: Stats['byDay'][number]) => [d.date, d]));
    for (let d = from; d < toExcl && days.length < 400; d = d.plus({ days: 1 })) {
      const key = d.toISODate()!;
      days.push(seen.get(key) ?? { date: key, bookings: 0, revenueCents: 0 });
    }

    const { past, ...rest } = totals;
    return {
      from: from.toISODate()!, to: toExcl.minus({ days: 1 }).toISODate()!, timezone: tz,
      ...rest,
      noShowRate: past ? Math.round((totals.noShows / past) * 1000) / 1000 : null,
      newCustomers: fresh.n,
      byDay: days, byService, byStaff,
    };
  }
}
