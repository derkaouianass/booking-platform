import { HttpException, HttpStatus } from '@nestjs/common';

/**
 * Subscription plans. Billing (phase 2) will change a shop's plan; until then
 * every new shop is on "free" and the limits below are enforced by the API.
 *   free: 1 staff member, 50 bookings a month, "Book via ..." on the booking page
 *   pro:  unlimited bookings, WhatsApp reminders
 *   team: several staff members, branches, advanced reports
 * null = no limit.
 */
export type Plan = 'free' | 'pro' | 'team';

export interface PlanLimits {
  maxActiveStaff: number | null;
  maxBookingsPerMonth: number | null;
  /** "Book via <brand>" footer on the public booking page. */
  showBranding: boolean;
  /** Modeled only for now: reminders are sent on every plan during the pilot. */
  whatsappReminders: boolean;
}

export const PLAN_LIMITS: Record<Plan, PlanLimits> = {
  free: { maxActiveStaff: 1, maxBookingsPerMonth: 50, showBranding: true, whatsappReminders: false },
  pro: { maxActiveStaff: 1, maxBookingsPerMonth: null, showBranding: false, whatsappReminders: true },
  team: { maxActiveStaff: null, maxBookingsPerMonth: null, showBranding: false, whatsappReminders: true },
};

export const limitsOf = (plan: string): PlanLimits => PLAN_LIMITS[(plan as Plan) in PLAN_LIMITS ? (plan as Plan) : 'free'];

/** 403 with a stable code the dashboard and the booking page can react to. */
export class PlanLimitException extends HttpException {
  constructor(code: 'PLAN_LIMIT_STAFF' | 'PLAN_LIMIT_BOOKINGS', message: string) {
    super({ code, message }, HttpStatus.FORBIDDEN);
  }
}
