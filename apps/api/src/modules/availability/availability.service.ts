import { BadRequestException, Injectable } from '@nestjs/common';
import { DateTime } from 'luxon';
import { config } from '../../config.js';
import { DatabaseService } from '../../shared/database/database.service.js';
import { BusinessService, Staff, Tenant } from '../business/business.service.js';
import { Range, computeSlots, fitsSchedule, localDateOf, workingWindows } from './slot-math.js';

export interface Slot { startsAt: string; endsAt: string; staffIds: string[] }

@Injectable()
export class AvailabilityService {
  constructor(private readonly db: DatabaseService, private readonly business: BusinessService) {}

  /**
   * Active bookings of a staff member in a UTC range.
   * NOTE: read-only access to the booking schema. When Availability becomes its
   * own service (phase 3) this turns into a local projection fed by
   * BookingCreated / BookingCancelled events.
   */
  private async busyBookings(staffId: string, from: Date, to: Date): Promise<Range[]> {
    return this.db.query(
      `SELECT lower(period) AS start, upper(period) AS "end" FROM booking.bookings
       WHERE staff_id = $1 AND status <> 'cancelled' AND period && tstzrange($2, $3, '[)')`,
      [staffId, from, to]);
  }

  private async staffDay(tenant: Tenant, staff: Staff, localDate: string) {
    const windows = workingWindows(localDate, tenant.timezone, await this.business.getWorkingHours(staff.id));
    if (!windows.length) return { windows, timeOff: [] as Range[] };
    const from = windows[0].start, to = windows[windows.length - 1].end;
    return { windows, timeOff: await this.business.getTimeOff(staff.id, from, to) };
  }

  /** Free start times for a service on a local date (tenant timezone), merged across eligible staff. */
  async slots(tenant: Tenant, serviceId: string, localDate: string, staffId?: string, now = new Date()): Promise<Slot[]> {
    if (!DateTime.fromISO(localDate).isValid) throw new BadRequestException('تاريخ غير صالح');
    const service = await this.business.getService(tenant.id, serviceId);
    if (!service.active) return [];
    let staff = await this.business.listStaff(tenant.id, { serviceId });
    if (staffId) staff = staff.filter((s) => s.id === staffId);

    const byStart = new Map<number, string[]>();
    for (const s of staff) {
      const { windows, timeOff } = await this.staffDay(tenant, s, localDate);
      if (!windows.length) continue;
      const bookings = await this.busyBookings(s.id, windows[0].start, windows[windows.length - 1].end);
      const starts = computeSlots({
        windows, busy: [...timeOff, ...bookings],
        durationMinutes: service.durationMinutes, stepMinutes: config.slotStepMinutes, notBefore: now,
      });
      for (const t of starts) byStart.set(+t, [...(byStart.get(+t) ?? []), s.id]);
    }
    const dur = service.durationMinutes * 60_000;
    return [...byStart.entries()].sort(([a], [b]) => a - b).map(([t, staffIds]) => ({
      startsAt: new Date(t).toISOString(), endsAt: new Date(t + dur).toISOString(), staffIds,
    }));
  }

  /**
   * Checks the schedule side of a booking: inside working hours and not during
   * time off. Overlap with other bookings is NOT checked here on purpose: the
   * database exclusion constraint is the single source of truth for that.
   */
  async fitsSchedule(tenant: Tenant, staff: Staff, start: Date, end: Date): Promise<boolean> {
    const { windows, timeOff } = await this.staffDay(tenant, staff, localDateOf(start, tenant.timezone));
    return fitsSchedule({ start, end }, windows, timeOff);
  }
}
