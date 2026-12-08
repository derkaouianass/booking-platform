/**
 * Creates a demo shop for local testing. Safe to run several times.
 *   pnpm seed
 * Booking page data:  GET /v1/public/tenants/salon-demo
 */
import { Client } from 'pg';
import { config, loadedEnvFile } from '../config.js';
import { explainDatabaseError } from '../shared/database/explain-error.js';
import { migrate } from '../shared/database/migrate.js';

const SLUG = 'salon-demo';
const OWNER_PHONE = '+212600000001';

const SERVICES = [
  { name: 'حلاقة', duration: 30, price: 5000 },
  { name: 'حلاقة ولحية', duration: 45, price: 7000 },
  { name: 'تشذيب اللحية', duration: 15, price: 2500 },
];
const STAFF = ['أمين', 'يوسف'];
// Monday (1) to Saturday (6), with a lunch break. Local time, Africa/Casablanca.
const HOURS = [1, 2, 3, 4, 5, 6].flatMap((weekday) => [
  { weekday, start: '09:00', end: '13:00' },
  { weekday, start: '14:00', end: '19:00' },
]);

async function seed() {
  if (loadedEnvFile) console.log(`Loaded environment from ${loadedEnvFile}`);
  await migrate();
  const db = new Client({ connectionString: config.databaseUrl });
  await db.connect();
  try {
    const existing = await db.query('SELECT id FROM business.tenants WHERE slug = $1', [SLUG]);
    if (existing.rowCount) {
      console.log(`Demo shop "${SLUG}" already exists (id ${existing.rows[0].id}). Nothing to do.`);
      return;
    }
    await db.query('BEGIN');
    const owner = await db.query(
      `INSERT INTO identity.users (phone, full_name) VALUES ($1, 'Demo Owner')
       ON CONFLICT (phone) DO UPDATE SET phone = EXCLUDED.phone RETURNING id`, [OWNER_PHONE]);
    const tenant = await db.query(
      `INSERT INTO business.tenants (slug, name) VALUES ($1, 'صالون تجريبي') RETURNING id`, [SLUG]);
    const tenantId = tenant.rows[0].id;
    await db.query(`INSERT INTO identity.memberships (user_id, tenant_id, role) VALUES ($1, $2, 'owner')`,
      [owner.rows[0].id, tenantId]);
    const serviceIds: string[] = [];
    for (const s of SERVICES) {
      const r = await db.query(
        `INSERT INTO business.services (tenant_id, name, duration_minutes, price_cents) VALUES ($1, $2, $3, $4) RETURNING id`,
        [tenantId, s.name, s.duration, s.price]);
      serviceIds.push(r.rows[0].id);
    }
    for (const name of STAFF) {
      const st = await db.query(`INSERT INTO business.staff (tenant_id, display_name) VALUES ($1, $2) RETURNING id`, [tenantId, name]);
      for (const sid of serviceIds) {
        await db.query('INSERT INTO business.staff_services (staff_id, service_id) VALUES ($1, $2)', [st.rows[0].id, sid]);
      }
      for (const h of HOURS) {
        await db.query('INSERT INTO business.working_hours (staff_id, weekday, start_time, end_time) VALUES ($1, $2, $3, $4)',
          [st.rows[0].id, h.weekday, h.start, h.end]);
      }
    }
    await db.query('COMMIT');
    console.log(`Created demo shop "${SLUG}" (id ${tenantId})`);
    console.log(`  Owner phone: ${OWNER_PHONE} (log in with POST /v1/auth/otp/request; the code is printed in the API log)`);
    console.log(`  Services: ${SERVICES.map((s) => s.name).join(', ')}  |  Staff: ${STAFF.join(', ')}`);
    console.log(`  Try: http://localhost:${config.port}/v1/public/tenants/${SLUG}`);
  } catch (e) {
    await db.query('ROLLBACK').catch(() => undefined);
    throw e;
  } finally {
    await db.end();
  }
}

seed().catch((err) => {
  const hint = explainDatabaseError(err, config.databaseUrl);
  console.error(hint ? `\n${hint}\n` : err);
  process.exit(1);
});
