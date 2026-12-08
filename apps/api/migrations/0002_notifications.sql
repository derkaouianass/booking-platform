-- =====================================================================
-- 0002_notifications: transactional outbox + scheduled WhatsApp/SMS
-- messages (booking reminders 24h and 2h before the appointment).
-- =====================================================================

-- ---------------------------------------------------------------------
-- booking.outbox: integration events written in the SAME transaction as
-- the booking change, then relayed to the EventBus. An event is only
-- marked published once every subscriber handled it, so a crash or a
-- failing subscriber never loses a reminder (at-least-once delivery;
-- subscribers must be idempotent).
-- ---------------------------------------------------------------------
CREATE TABLE booking.outbox (
  seq              bigserial PRIMARY KEY,           -- publication order
  event_id         uuid NOT NULL UNIQUE,
  event_type       text NOT NULL,
  tenant_id        uuid NOT NULL,
  payload          jsonb NOT NULL,                  -- the full serialized event
  created_at       timestamptz NOT NULL DEFAULT now(),
  published_at     timestamptz,
  attempts         int NOT NULL DEFAULT 0,
  next_attempt_at  timestamptz NOT NULL DEFAULT now(),
  last_error       text
);
CREATE INDEX outbox_unpublished_idx ON booking.outbox (next_attempt_at, seq) WHERE published_at IS NULL;

-- ---------------------------------------------------------------------
-- notifications
-- ---------------------------------------------------------------------
CREATE SCHEMA IF NOT EXISTS notifications;

CREATE TYPE notifications.message_status AS ENUM (
  'pending',    -- waiting for send_at / next retry
  'sending',    -- claimed by a dispatcher (lease until next_attempt_at)
  'sent',       -- accepted by WhatsApp or the SMS provider
  'failed',     -- gave up after retries or a permanent error
  'cancelled',  -- booking cancelled before the message went out
  'expired'     -- too late to be useful (e.g. the server was down)
);

CREATE TABLE notifications.scheduled_messages (
  id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id            uuid NOT NULL,          -- business.tenants.id (no cross-module FK)
  booking_id           uuid NOT NULL,          -- booking.bookings.id (no cross-module FK)
  kind                 text NOT NULL CHECK (kind IN ('reminder_24h', 'reminder_2h')),
  recipient            text NOT NULL CHECK (recipient ~ '^\+[1-9][0-9]{6,14}$'),
  payload              jsonb NOT NULL,         -- BookingSnapshot used to render the message
  send_at              timestamptz NOT NULL,
  expires_at           timestamptz NOT NULL,   -- never send after this instant
  next_attempt_at      timestamptz NOT NULL,
  status               notifications.message_status NOT NULL DEFAULT 'pending',
  attempts             int NOT NULL DEFAULT 0,
  channel              text CHECK (channel IN ('whatsapp', 'sms')),
  provider_message_id  text,
  last_error           text,
  created_at           timestamptz NOT NULL DEFAULT now(),
  updated_at           timestamptz NOT NULL DEFAULT now(),
  sent_at              timestamptz,
  -- One reminder of each kind per booking: makes event handling idempotent.
  CONSTRAINT scheduled_messages_once UNIQUE (booking_id, kind)
);
CREATE INDEX scheduled_messages_due_idx ON notifications.scheduled_messages (next_attempt_at)
  WHERE status IN ('pending', 'sending');
CREATE INDEX scheduled_messages_tenant_idx ON notifications.scheduled_messages (tenant_id, send_at);
