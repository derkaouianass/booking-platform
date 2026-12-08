import { existsSync } from 'fs';
import { join } from 'path';

// Pick up TEST_DATABASE_URL from the repository's .env, if there is one.
const rootEnv = join(import.meta.dirname, '..', '..', '..', '.env');
if (existsSync(rootEnv)) process.loadEnvFile(rootEnv);

process.env.NODE_ENV = 'test';
// Default: Postgres from docker-compose (port 5433). The suite drops and recreates this database on every run.
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL ?? 'postgres://booking:booking@localhost:5433/booking_test';
// Tests drive the outbox relay and the reminder dispatcher by hand.
process.env.OUTBOX_POLL_MS = '0';
process.env.REMINDER_POLL_MS = '0';
export {};
