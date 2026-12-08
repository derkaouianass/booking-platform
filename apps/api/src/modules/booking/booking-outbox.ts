import { Injectable, Logger, OnApplicationBootstrap, OnApplicationShutdown } from '@nestjs/common';
import { config } from '../../config.js';
import { DatabaseService, Queryable } from '../../shared/database/database.service.js';
import { EventBus } from '../../shared/events/event-bus.js';
import { AppEvent } from '../../shared/events/events.js';

const RELAY_LOCK = 727275;
const BATCH = 100;

/**
 * Transactional outbox for Booking events.
 * enqueue() runs inside the booking transaction, so an event exists if and
 * only if the booking change committed. relay() publishes pending events in
 * order and marks them published only after every subscriber succeeded.
 */
@Injectable()
export class BookingOutbox implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly logger = new Logger('BookingOutbox');
  private timer?: NodeJS.Timeout;

  constructor(private readonly db: DatabaseService, private readonly bus: EventBus) {}

  async enqueue(q: Queryable, event: AppEvent): Promise<void> {
    await q.query(
      `INSERT INTO booking.outbox (event_id, event_type, tenant_id, payload) VALUES ($1, $2, $3, $4)`,
      [event.id, event.type, event.tenantId, JSON.stringify(event)],
    );
  }

  /**
   * Publishes everything that is due. Only one relay runs at a time (advisory
   * lock); a concurrent call returns at once, and the running relay loops
   * until nothing is left, so it also picks up rows committed meanwhile.
   * Returns the number of events published.
   */
  async relay(): Promise<number> {
    let total = 0;
    for (;;) {
      const n = await this.db.tx(async (c) => {
        const { rows: [lock] } = await c.query('SELECT pg_try_advisory_xact_lock($1) AS ok', [RELAY_LOCK]);
        if (!lock.ok) return -1;
        const { rows } = await c.query<{ seq: string; payload: AppEvent; attempts: number }>(
          `SELECT seq, payload, attempts FROM booking.outbox
           WHERE published_at IS NULL AND next_attempt_at <= now()
           ORDER BY seq LIMIT $1`, [BATCH]);
        let published = 0;
        for (const row of rows) {
          try {
            await this.bus.publish(row.payload);
            await c.query('UPDATE booking.outbox SET published_at = now(), attempts = attempts + 1, last_error = NULL WHERE seq = $1', [row.seq]);
            published++;
          } catch (err) {
            const backoffSec = Math.min(2 ** row.attempts * 5, 600);
            await c.query(
              `UPDATE booking.outbox SET attempts = attempts + 1, last_error = $2,
                 next_attempt_at = now() + make_interval(secs => $3) WHERE seq = $1`,
              [row.seq, String((err as Error).message).slice(0, 1000), backoffSec]);
          }
        }
        return rows.length ? published || 0 : null;
      });
      if (n === -1 || n === null) return total;
      total += n;
      if (n === 0) return total; // whole batch failed: leave it to the backoff
    }
  }

  /** Relay right after a commit; never fails the caller (the poller retries). */
  async relaySoon(): Promise<void> {
    await this.relay().catch((err) => this.logger.error(`Outbox relay failed: ${err?.message ?? err}`));
  }

  onApplicationBootstrap() {
    if (config.outboxPollMs > 0) {
      this.timer = setInterval(() => void this.relaySoon(), config.outboxPollMs);
      this.timer.unref();
    }
  }

  onApplicationShutdown() {
    clearInterval(this.timer);
  }
}
