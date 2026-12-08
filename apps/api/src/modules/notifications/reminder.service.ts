import { Injectable, Logger, OnApplicationBootstrap, OnApplicationShutdown, OnModuleInit } from '@nestjs/common';
import { config } from '../../config.js';
import { DatabaseService } from '../../shared/database/database.service.js';
import { EventBus } from '../../shared/events/event-bus.js';
import { BookingSnapshot } from '../../shared/events/events.js';
import { ReminderKind, toLocale } from '../../shared/messaging/messages.js';
import { DeliveryError, Messenger, mask } from '../../shared/messaging/messenger.js';
import { ALL_REMINDER_KINDS, MAX_ATTEMPTS, planReminders, retryDelayMs } from './reminder-policy.js';

interface DueMessage {
  id: string; kind: ReminderKind; recipient: string; payload: BookingSnapshot;
  expiresAt: Date; attempts: number;
}

/**
 * Booking reminders on WhatsApp (SMS fallback).
 * Nobody calls this module: it listens to BookingCreated / BookingCancelled,
 * stores what to send in notifications.scheduled_messages, and a dispatcher
 * sends what is due. Handlers are idempotent (events can be delivered twice).
 */
@Injectable()
export class ReminderService implements OnModuleInit, OnApplicationBootstrap, OnApplicationShutdown {
  private readonly logger = new Logger('Reminders');
  private timer?: NodeJS.Timeout;
  private running = false;

  constructor(
    private readonly db: DatabaseService,
    private readonly bus: EventBus,
    private readonly messenger: Messenger,
  ) {}

  onModuleInit() {
    this.bus.subscribe('BookingCreated', (e) => this.schedule(e.tenantId, e.payload));
    this.bus.subscribe('BookingCancelled', (e) => this.cancel(e.tenantId, e.payload));
    this.bus.subscribe('BookingRescheduled', (e) => this.reschedule(e.tenantId, e.payload));
  }

  /** Plans the 24h and 2h reminders for a new booking. */
  async schedule(tenantId: string, b: BookingSnapshot, now = new Date()): Promise<void> {
    for (const p of planReminders(new Date(b.startsAt), now)) {
      // DO NOTHING on conflict: a redelivered event, or a cancellation that arrived first, wins.
      await this.db.query(
        `INSERT INTO notifications.scheduled_messages
           (tenant_id, booking_id, kind, recipient, payload, send_at, expires_at, next_attempt_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $6)
         ON CONFLICT (booking_id, kind) DO NOTHING`,
        [tenantId, b.bookingId, p.kind, b.customerPhone, JSON.stringify(b), p.sendAt, p.expiresAt]);
    }
  }

  /**
   * The booking moved: plan both reminders again for the new time (a reminder
   * already sent for the old time is sent again for the new one). A reminder
   * whose time has passed for the new slot is cancelled.
   */
  async reschedule(tenantId: string, b: BookingSnapshot, now = new Date()): Promise<void> {
    const plans = planReminders(new Date(b.startsAt), now);
    for (const p of plans) {
      await this.db.query(
        `INSERT INTO notifications.scheduled_messages
           (tenant_id, booking_id, kind, recipient, payload, send_at, expires_at, next_attempt_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $6)
         ON CONFLICT (booking_id, kind) DO UPDATE SET
           payload = EXCLUDED.payload, send_at = EXCLUDED.send_at, expires_at = EXCLUDED.expires_at,
           next_attempt_at = EXCLUDED.next_attempt_at, status = 'pending', attempts = 0,
           channel = NULL, provider_message_id = NULL, last_error = NULL, sent_at = NULL, updated_at = now()`,
        [tenantId, b.bookingId, p.kind, b.customerPhone, JSON.stringify(b), p.sendAt, p.expiresAt]);
    }
    const planned = plans.map((p) => p.kind);
    await this.db.query(
      `UPDATE notifications.scheduled_messages SET status = 'cancelled', updated_at = now()
       WHERE booking_id = $1 AND status = 'pending' AND NOT (kind = ANY($2::text[]))`, [b.bookingId, planned]);
  }

  /**
   * A cancelled booking must never get a reminder. Pending rows become
   * 'cancelled'; if the cancellation is processed before the creation, a
   * cancelled tombstone is inserted so the late BookingCreated is ignored.
   */
  async cancel(tenantId: string, b: BookingSnapshot): Promise<void> {
    for (const kind of ALL_REMINDER_KINDS) {
      await this.db.query(
        `INSERT INTO notifications.scheduled_messages
           (tenant_id, booking_id, kind, recipient, payload, send_at, expires_at, next_attempt_at, status)
         VALUES ($1, $2, $3, $4, $5, now(), now(), now(), 'cancelled')
         ON CONFLICT (booking_id, kind) DO UPDATE SET status = 'cancelled', updated_at = now()
           WHERE scheduled_messages.status = 'pending'`,
        [tenantId, b.bookingId, kind, b.customerPhone, JSON.stringify(b)]);
    }
  }

  /** Sends every reminder that is due at `now`. Returns how many were processed. */
  async dispatchDue(now = new Date(), batchSize = 50): Promise<number> {
    // Claim with a 5-minute lease: a crashed dispatcher's rows become due again.
    const due = await this.db.query<DueMessage>(
      `UPDATE notifications.scheduled_messages m
       SET status = 'sending', attempts = attempts + 1, next_attempt_at = $1::timestamptz + interval '5 minutes', updated_at = now()
       WHERE id IN (
         SELECT id FROM notifications.scheduled_messages
         WHERE status IN ('pending', 'sending') AND next_attempt_at <= $1
         ORDER BY next_attempt_at LIMIT $2 FOR UPDATE SKIP LOCKED)
       RETURNING id, kind, recipient, payload, expires_at AS "expiresAt", attempts`,
      [now, batchSize]);

    for (const m of due) {
      if (+now > +m.expiresAt) {
        await this.finish(m.id, 'expired', { error: 'too late to send' });
        continue;
      }
      try {
        const d = await this.messenger.send({ kind: m.kind, to: m.recipient, locale: toLocale(m.payload.locale), booking: m.payload });
        await this.finish(m.id, 'sent', { channel: d.channel, providerMessageId: d.providerMessageId });
      } catch (err) {
        const retryable = err instanceof DeliveryError ? err.retryable : true;
        const message = String((err as Error)?.message ?? err).slice(0, 1000);
        if (retryable && m.attempts < MAX_ATTEMPTS) {
          await this.db.query(
            `UPDATE notifications.scheduled_messages
             SET status = 'pending', last_error = $2, next_attempt_at = $3, updated_at = now() WHERE id = $1`,
            [m.id, message, new Date(+now + retryDelayMs(m.attempts))]);
        } else {
          this.logger.error(`${m.kind} for ${mask(m.recipient)} failed for good: ${message}`);
          await this.finish(m.id, 'failed', { error: message });
        }
      }
    }
    return due.length;
  }

  private async finish(id: string, status: 'sent' | 'failed' | 'expired',
    r: { channel?: string; providerMessageId?: string | null; error?: string }) {
    await this.db.query(
      `UPDATE notifications.scheduled_messages
       SET status = $2::notifications.message_status, channel = $3, provider_message_id = $4, last_error = $5, updated_at = now(),
           sent_at = CASE WHEN $2::text = 'sent' THEN now() END
       WHERE id = $1`,
      [id, status, r.channel ?? null, r.providerMessageId ?? null, r.error ?? null]);
  }

  onApplicationBootstrap() {
    if (config.reminderPollMs <= 0) return;
    this.timer = setInterval(async () => {
      if (this.running) return;
      this.running = true;
      try {
        while ((await this.dispatchDue()) > 0) { /* drain backlog */ }
      } catch (err) {
        this.logger.error(`Dispatcher failed: ${(err as Error)?.message ?? err}`);
      } finally {
        this.running = false;
      }
    }, config.reminderPollMs);
    this.timer.unref();
  }

  onApplicationShutdown() {
    clearInterval(this.timer);
  }
}
