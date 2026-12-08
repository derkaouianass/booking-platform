# Architecture notes (phase 1)

- **Module boundaries.** Each module owns one Postgres schema. No cross-schema foreign keys. Modules talk through exported services (synchronous reads) and the `EventBus` (integration events).
- **Known coupling.** `AvailabilityService` reads `booking.bookings` directly (read-only). When Availability is extracted (phase 3), it will build its own projection from `BookingCreated` / `BookingCancelled`.
- **Events.** Published after the write succeeds. In-process delivery is at-most-once; before Notifications depends on it for reminders, add a transactional outbox table (`booking.outbox`) written in the same transaction as the booking, relayed to RabbitMQ/NATS.
- **Double booking.** Guarded only by `bookings_no_overlap` (GiST exclusion on `staff_id`, `period`). Application code checks working hours and time off; overlap is left to the DB and mapped from SQLSTATE `23P01` to HTTP 409. With no staff chosen, BookingService tries each eligible staff member in turn.
- **Time.** `timestamptz` everywhere for instants. Weekly hours are local `time` values resolved with the tenant's IANA zone through Luxon for each date (handles Morocco's Ramadan / 2026 GMT changes). API accepts only ISO-8601 instants with an explicit offset.
- **Stack versions.** NestJS 12 (ESM), TypeScript 6, Vitest 4, Node 22, pnpm 10, PostgreSQL 16.
