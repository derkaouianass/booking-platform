import type { ReminderKind } from '../../shared/messaging/messages.js';

const HOUR = 3_600_000;
const MINUTE = 60_000;

export interface ReminderPlan { kind: ReminderKind; sendAt: Date; expiresAt: Date }

/**
 * When to remind, and until when a late reminder is still worth sending
 * (e.g. after downtime). Pure function, so it is easy to test.
 *
 * - 24h before; still sendable for 6 hours, never later than 2h before the
 *   appointment (from then on the 2h reminder takes over).
 * - 2h before; still sendable until 30 minutes before the appointment.
 * A reminder whose send time has already passed when the booking is made is
 * skipped: someone booking 5 hours ahead only gets the 2h reminder.
 */
export function planReminders(startsAt: Date, now: Date): ReminderPlan[] {
  const start = +startsAt;
  const plans: ReminderPlan[] = [
    { kind: 'reminder_24h', sendAt: new Date(start - 24 * HOUR), expiresAt: new Date(Math.min(start - 24 * HOUR + 6 * HOUR, start - 2 * HOUR)) },
    { kind: 'reminder_2h', sendAt: new Date(start - 2 * HOUR), expiresAt: new Date(start - 30 * MINUTE) },
  ];
  return plans.filter((p) => +p.sendAt > +now);
}

export const ALL_REMINDER_KINDS: ReminderKind[] = ['reminder_24h', 'reminder_2h'];

/** Retry delay after a temporary failure: 1, 2, 4, 8 minutes... capped at 15. */
export const retryDelayMs = (attempts: number) => Math.min(2 ** Math.max(attempts - 1, 0), 15) * MINUTE;
export const MAX_ATTEMPTS = 5;
