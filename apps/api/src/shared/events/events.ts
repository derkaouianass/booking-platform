/**
 * Integration events shared between modules. These are the contract that
 * Notifications, Analytics, and future services (reviews, ...) listen to.
 * Keep them serializable: they will travel over RabbitMQ/NATS later.
 */
export interface DomainEvent<TType extends string = string, TPayload = unknown> {
  id: string;
  type: TType;
  occurredAt: string; // ISO-8601 UTC
  tenantId: string;
  payload: TPayload;
}

export interface BookingSnapshot {
  bookingId: string;
  staffId: string;
  serviceId: string;
  customerPhone: string;
  customerName: string | null;
  startsAt: string; // ISO-8601 UTC
  endsAt: string;   // ISO-8601 UTC
  timezone: string; // tenant IANA timezone, for rendering messages
  // Display data so listeners (Notifications, Analytics) need no synchronous lookups.
  tenantName: string;
  tenantSlug: string;
  locale: string;   // tenant locale, e.g. ar-MA, fr-MA
  serviceName: string;
  staffName: string;
}

export type BookingCreated = DomainEvent<'BookingCreated', BookingSnapshot>;
export type BookingCancelled = DomainEvent<'BookingCancelled', BookingSnapshot & { cancelledBy: 'customer' | 'business' }>;
/** Moved to another time and/or staff member. Same booking id: reminders are re-planned. */
export type BookingRescheduled = DomainEvent<'BookingRescheduled', BookingSnapshot & { previousStartsAt: string }>;
export type ReminderDue = DomainEvent<'ReminderDue', BookingSnapshot & { leadTime: '24h' | '2h' }>;

export type AppEvent = BookingCreated | BookingCancelled | BookingRescheduled | ReminderDue;
export type AppEventType = AppEvent['type'];
export type EventOf<T extends AppEventType> = Extract<AppEvent, { type: T }>;
