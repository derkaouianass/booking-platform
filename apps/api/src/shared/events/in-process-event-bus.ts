import { Injectable, Logger } from '@nestjs/common';
import { AppEvent, AppEventType } from './events.js';
import { EventBus, EventHandler } from './event-bus.js';

/**
 * Phase 1 implementation: dispatch in the same process.
 * Handlers run asynchronously and in isolation: a failing subscriber never
 * breaks the publisher or other subscribers (same semantics as a broker).
 */
@Injectable()
export class InProcessEventBus extends EventBus {
  private readonly logger = new Logger('EventBus');
  private readonly handlers = new Map<AppEventType, EventHandler<any>[]>();
  private inFlight = new Set<Promise<void>>();

  subscribe<T extends AppEventType>(type: T, handler: EventHandler<T>): void {
    const list = this.handlers.get(type) ?? [];
    list.push(handler);
    this.handlers.set(type, list);
  }

  async publish(event: AppEvent): Promise<void> {
    for (const handler of this.handlers.get(event.type) ?? []) {
      const p = Promise.resolve()
        .then(() => handler(event))
        .catch((err) => this.logger.error(`Handler for ${event.type} failed: ${err?.message ?? err}`))
        .finally(() => this.inFlight.delete(p));
      this.inFlight.add(p);
    }
  }

  /** Test helper: wait until all dispatched handlers settle. */
  async drain(): Promise<void> {
    while (this.inFlight.size) await Promise.all([...this.inFlight]);
  }
}
