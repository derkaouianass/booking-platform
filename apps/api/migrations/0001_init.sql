-- =====================================================================
-- 0001_init: Phase 1 foundation (modular monolith)
-- One PostgreSQL schema per module. No foreign keys cross module
-- boundaries, so each module can later move to its own database.
-- All instants are TIMESTAMPTZ (stored as UTC). Recurring rules such as
-- working hours are local wall-clock times interpreted in the tenant's
-- IANA timezone (default Africa/Casablanca).
-- =====================================================================

CREATE EXTENSION IF NOT EXISTS btree_gist;  -- needed for "staff_id WITH =" in a GiST exclusion constraint
CREATE EXTENSION IF NOT EXISTS pgcrypto;    -- gen_random_uuid()

CREATE SCHEMA IF NOT EXISTS identity;
CREATE SCHEMA IF NOT EXISTS business;
CREATE SCHEMA IF NOT EXISTS booking;

-- ---------------------------------------------------------------------
-- identity
-- ---------------------------------------------------------------------
CREATE TABLE identity.users (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  phone       text NOT NULL UNIQUE CHECK (phone ~ '^\+[1-9][0-9]{6,14}$'),  -- E.164
  full_name   text,
  created_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE identity.otp_challenges (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  phone        text NOT NULL,
  code_hash    text NOT NULL,
  expires_at   timestamptz NOT NULL,
  attempts     int NOT NULL DEFAULT 0,
  consumed_at  timestamptz,
  created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX otp_challenges_phone_idx ON identity.otp_challenges (phone, created_at DESC);

CREATE TYPE identity.member_role AS ENUM ('owner', 'staff');

CREATE TABLE identity.memberships (
  user_id    uuid NOT NULL REFERENCES identity.users(id) ON DELETE CASCADE,
  tenant_id  uuid NOT NULL,              -- business.tenants.id (cross-module, no FK)
  role       identity.member_role NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, tenant_id)
);

-- ---------------------------------------------------------------------
-- business (each tenant = one shop)
-- ---------------------------------------------------------------------
CREATE TABLE business.tenants (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  slug        text NOT NULL UNIQUE CHECK (slug ~ '^[a-z0-9](?:[a-z0-9-]{1,38}[a-z0-9])$'),
  name        text NOT NULL,
  timezone    text NOT NULL DEFAULT 'Africa/Casablanca',
  currency    char(3) NOT NULL DEFAULT 'MAD',
  locale      text NOT NULL DEFAULT 'ar-MA',
  created_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE business.services (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id         uuid NOT NULL REFERENCES business.tenants(id) ON DELETE CASCADE,
  name              text NOT NULL,
  duration_minutes  int  NOT NULL CHECK (duration_minutes BETWEEN 5 AND 600),
  price_cents       int  NOT NULL CHECK (price_cents >= 0),   -- smallest unit (centimes for MAD)
  active            boolean NOT NULL DEFAULT true,
  created_at        timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX services_tenant_idx ON business.services (tenant_id);

CREATE TABLE business.staff (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id     uuid NOT NULL REFERENCES business.tenants(id) ON DELETE CASCADE,
  user_id       uuid,                    -- identity.users.id when the staff member can log in
  display_name  text NOT NULL,
  active        boolean NOT NULL DEFAULT true,
  created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX staff_tenant_idx ON business.staff (tenant_id);

CREATE TABLE business.staff_services (
  staff_id    uuid NOT NULL REFERENCES business.staff(id) ON DELETE CASCADE,
  service_id  uuid NOT NULL REFERENCES business.services(id) ON DELETE CASCADE,
  PRIMARY KEY (staff_id, service_id)
);

-- Weekly schedule in LOCAL wall-clock time (tenant timezone).
-- weekday: 1 = Monday ... 7 = Sunday (ISO 8601). Several rows per day allow a lunch break.
CREATE TABLE business.working_hours (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  staff_id    uuid NOT NULL REFERENCES business.staff(id) ON DELETE CASCADE,
  weekday     smallint NOT NULL CHECK (weekday BETWEEN 1 AND 7),
  start_time  time NOT NULL,
  end_time    time NOT NULL,
  CHECK (start_time < end_time)
);
CREATE INDEX working_hours_staff_idx ON business.working_hours (staff_id, weekday);

-- One-off absences (holidays, sick days) as absolute UTC ranges.
CREATE TABLE business.time_off (
  id        uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  staff_id  uuid NOT NULL REFERENCES business.staff(id) ON DELETE CASCADE,
  period    tstzrange NOT NULL CHECK (NOT isempty(period)),
  reason    text
);
CREATE INDEX time_off_period_idx ON business.time_off USING gist (staff_id, period);

-- ---------------------------------------------------------------------
-- booking (the core)
-- ---------------------------------------------------------------------
CREATE TYPE booking.booking_status AS ENUM ('confirmed', 'cancelled', 'completed', 'no_show');

CREATE TABLE booking.bookings (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id       uuid NOT NULL,         -- business.tenants.id
  staff_id        uuid NOT NULL,         -- business.staff.id
  service_id      uuid NOT NULL,         -- business.services.id
  customer_phone  text NOT NULL CHECK (customer_phone ~ '^\+[1-9][0-9]{6,14}$'),
  customer_name   text,
  period          tstzrange NOT NULL,
  price_cents     int NOT NULL CHECK (price_cents >= 0),  -- snapshot at booking time
  status          booking.booking_status NOT NULL DEFAULT 'confirmed',
  created_at      timestamptz NOT NULL DEFAULT now(),
  cancelled_at    timestamptz,

  -- Half-open [start, end): a 10:00-10:30 booking does NOT overlap 10:30-11:00.
  CONSTRAINT bookings_period_valid CHECK (
    NOT isempty(period) AND lower_inc(period) AND NOT upper_inc(period)
    AND NOT lower_inf(period) AND NOT upper_inf(period)
  ),

  -- THE double-booking guard. Enforced by the database, so it holds even
  -- under concurrent requests, retries, or a bug in application code.
  -- Cancelled bookings free their slot.
  CONSTRAINT bookings_no_overlap EXCLUDE USING gist (
    staff_id WITH =,
    period   WITH &&
  ) WHERE (status <> 'cancelled')
);
CREATE INDEX bookings_tenant_period_idx ON booking.bookings USING gist (tenant_id, period);
CREATE INDEX bookings_customer_idx ON booking.bookings (customer_phone);
