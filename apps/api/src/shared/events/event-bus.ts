import { AppEvent, AppEventType, EventOf } from './events.js';

export type EventHandler<T extends AppEventType> = (event: EventOf<T>) => Promise<void> | void;

/**
 * Transport-agnostic event bus. Modules depend on this token only, so the
 * in-process implementation can be swapped for RabbitMQ or NATS without
 * touching publishers or subscribers.
 */
export abstract class EventBus {
  abstract publish(event: AppEvent): Promise<void>;
  abstract subscribe<T extends AppEventType>(type: T, handler: EventHandler<T>): void;
}
