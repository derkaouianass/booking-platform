import { AppEvent, AppEventType, EventOf } from './events.js';

export type EventHandler<T extends AppEventType> = (event: EventOf<T>) => Promise<void> | void;

/**
 * Transport-agnostic event bus. Modules depend on this token only, so the
 * in-process implementation can be swapped for RabbitMQ or NATS without
 * touching publishers or subscribers.
 *
 * Producers do not call publish() directly: they write to their outbox in the
 * same transaction as their change, and a relay publishes (see BookingOutbox).
 * publish() resolves once the event is safely handed over and rejects
 * otherwise, so the relay retries. Handlers must therefore be idempotent.
 */
export abstract class EventBus {
  abstract publish(event: AppEvent): Promise<void>;
  abstract subscribe<T extends AppEventType>(type: T, handler: EventHandler<T>): void;
}
