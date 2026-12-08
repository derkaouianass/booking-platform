import { Client } from 'pg';

/** Recreates the test database from scratch and applies all migrations. */
export default async function globalSetup() {
  await import('./env.js');
  const url = new URL(process.env.DATABASE_URL!);
  const dbName = url.pathname.slice(1);
  if (!dbName.endsWith('_test')) throw new Error(`Refusing to reset non-test database "${dbName}"`);
  const admin = new Client({ connectionString: Object.assign(new URL(url), { pathname: '/postgres' }).toString() });
  await admin.connect();
  await admin.query(`DROP DATABASE IF EXISTS "${dbName}" WITH (FORCE)`);
  await admin.query(`CREATE DATABASE "${dbName}"`);
  await admin.end();
  const { migrate } = await import('../src/shared/database/migrate.js');
  await migrate(process.env.DATABASE_URL, () => undefined);
}
