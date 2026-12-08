-- =====================================================================
-- 0003_dashboard: what the shop-owner dashboard needs.
--   * a plan per shop (free / pro / team) so free-plan limits can be enforced
--   * where a booking came from (customer online, or added by the shop)
--   * when a booking was last changed (reschedule, status)
-- =====================================================================

ALTER TABLE business.tenants
  ADD COLUMN plan text NOT NULL DEFAULT 'free' CHECK (plan IN ('free', 'pro', 'team'));

-- A login (identity.users) is linked to at most one staff row per shop.
CREATE UNIQUE INDEX staff_tenant_user_uidx ON business.staff (tenant_id, user_id) WHERE user_id IS NOT NULL;

ALTER TABLE booking.bookings
  ADD COLUMN source text NOT NULL DEFAULT 'online' CHECK (source IN ('online', 'business')),
  ADD COLUMN updated_at timestamptz NOT NULL DEFAULT now();

-- Free-plan quota counts the bookings created in a month.
CREATE INDEX bookings_tenant_created_idx ON booking.bookings (tenant_id, created_at);
-- Customers list: one row per phone number of a shop.
CREATE INDEX bookings_tenant_customer_idx ON booking.bookings (tenant_id, customer_phone);
