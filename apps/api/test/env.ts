process.env.DATABASE_URL ??= process.env.TEST_DATABASE_URL ?? 'postgres://postgres:postgres@localhost:5432/booking_test';
// Tests drive the outbox relay and the reminder dispatcher by hand.
process.env.OUTBOX_POLL_MS = '0';
process.env.REMINDER_POLL_MS = '0';
export {};
