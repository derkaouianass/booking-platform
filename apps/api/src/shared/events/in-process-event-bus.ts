import { Injectable, Logger } from '@nestjs/common';
import { AppEvent, AppEventType } from './events.js';
import { EventBus, EventHandler } from './event-bus.js';

/**
 * Phase 1 implementation: dispatch in the same process.
 * Every handler runs, in isolation: one failing subscriber never prevents the
 * others from running. publish() rejects if any handler failed, so the outbox
 * relay retries the event (the equivalent of a broker nack).
 */
@Injectable()
export class InProcessEventBus extends EventBus {
  private readonly logger = new Logger('EventBus');
  private readonly handlers = new Map<AppEventType, EventHandler<any>[]>();
  private readonly inFlight = new Set<Promise<unknown>>();

  subscribe<T extends AppEventType>(type: T, handler: EventHandler<T>): void {
    const list = this.handlers.get(type) ?? [];
    list.push(handler);
    this.handlers.set(type, list);
  }

  async publish(event: AppEvent): Promise<void> {
    const run = Promise.allSettled((this.handlers.get(event.type) ?? []).map((h) => Promise.resolve().then(() => h(event))));
    this.inFlight.add(run);
    const results = await run.finally(() => this.inFlight.delete(run));
    const failures = results.filter((r): r is PromiseRejectedResult => r.status === 'rejected');
    for (const f of failures) this.logger.error(`Handler for ${event.type} failed: ${f.reason?.message ?? f.reason}`);
    if (failures.length) throw new AggregateError(failures.map((f) => f.reason), `${failures.length} handler(s) failed for ${event.type}`);
  }

  /** Test helper: wait until all dispatched handlers settle. */
  async drain(): Promise<void> {
    while (this.inFlight.size) await Promise.allSettled([...this.inFlight]);
  }
}
