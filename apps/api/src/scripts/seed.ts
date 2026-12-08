/**
 * Creates a demo shop for local testing. Safe to run several times: on an
 * existing demo shop it only adds what is missing (dashboard logins, demo bookings).
 *   pnpm seed
 * Booking page:  http://localhost:3001/salon-demo
 * Dashboard:     http://localhost:3001/dashboard  (owner 0600000001, staff 0600000002)
 */
import { DateTime } from 'luxon';
import { Client } from 'pg';
import { config, loadedEnvFile } from '../config.js';
import { explainDatabaseError } from '../shared/database/explain-error.js';
import { migrate } from '../shared/database/migrate.js';

const SLUG = 'salon-demo';
const OWNER_PHONE = '+212600000001';
/** Youssef can log in to the dashboard as a staff member (sees only his calendar). */
const STAFF_PHONE = '+212600000002';
const TZ = 'Africa/Casablanca';

/** Demo customers. Their numbers (+2126000001xx) mark the demo bookings, so they are added only once. */
const CUSTOMERS = [
  'كريم', 'سعيد', 'ياسين', 'حمزة', 'مهدي', 'عمر', 'أنس', 'بلال', 'زكرياء', 'إلياس',
  'Rachid', 'Hicham', 'Mehdi', 'Othmane', 'Ayoub', 'Nabil', 'Adil', 'Reda',
].map((name, i) => ({ name, phone: `+2126000001${String(i + 10).padStart(2, '0')}` }));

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
      const tenantId = existing.rows[0].id;
      console.log(`Demo shop "${SLUG}" already exists (id ${tenantId}). Adding what is missing...`);
      await dashboardExtras(db, tenantId);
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
    console.log(`  Services: ${SERVICES.map((s) => s.name).join(', ')}  |  Staff: ${STAFF.join(', ')}`);
    await dashboardExtras(db, tenantId);
  } catch (e) {
    await db.query('ROLLBACK').catch(() => undefined);
    throw e;
  } finally {
    await db.end();
  }
}

/**
 * Dashboard demo: the "team" plan (two staff members), dashboard logins for
 * the owner (as Amine) and for Youssef, and three weeks of bookings so the
 * calendar, customers and stats pages have something to show.
 */
async function dashboardExtras(db: Client, tenantId: string) {
  await db.query(`UPDATE business.tenants SET plan = 'team' WHERE id = $1`, [tenantId]);
  const staff = (await db.query(
    `SELECT id, display_name FROM business.staff WHERE tenant_id = $1 AND active ORDER BY created_at`, [tenantId])).rows;
  const services = (await db.query(
    `SELECT id, duration_minutes, price_cents FROM business.services WHERE tenant_id = $1 AND active ORDER BY created_at`, [tenantId])).rows;

  // Logins: owner works as the first staff member, Youssef as staff.
  const logins: [string, string, 'owner' | 'staff'][] = [[OWNER_PHONE, staff[0]?.id, 'owner'], [STAFF_PHONE, staff[1]?.id, 'staff']];
  for (const [phone, staffId, role] of logins) {
    if (!staffId) continue;
    const u = await db.query(
      `INSERT INTO identity.users (phone) VALUES ($1) ON CONFLICT (phone) DO UPDATE SET phone = EXCLUDED.phone RETURNING id`, [phone]);
    const userId = u.rows[0].id;
    await db.query(
      `INSERT INTO identity.memberships (user_id, tenant_id, role) VALUES ($1, $2, $3)
       ON CONFLICT (user_id, tenant_id) DO NOTHING`, [userId, tenantId, role]);
    const linked = await db.query('SELECT 1 FROM business.staff WHERE tenant_id = $1 AND user_id = $2', [tenantId, userId]);
    if (!linked.rowCount) await db.query('UPDATE business.staff SET user_id = $2 WHERE id = $1 AND user_id IS NULL', [staffId, userId]);
  }

  const already = await db.query(
    `SELECT 1 FROM booking.bookings WHERE tenant_id = $1 AND customer_phone LIKE '+2126000001%' LIMIT 1`, [tenantId]);
  let added = 0;
  if (!already.rowCount && staff.length && services.length) {
    // Deterministic pseudo-random numbers: every run of a fresh database looks the same.
    let state = 42;
    const rand = () => ((state = (state * 1103515245 + 12345) % 2 ** 31) / 2 ** 31);
    const pick = <T>(xs: T[]) => xs[Math.floor(rand() * xs.length)];
    const now = DateTime.now().setZone(TZ);
    const workingHours = (await db.query(
      `SELECT staff_id, weekday, to_char(start_time, 'HH24:MI') AS start, to_char(end_time, 'HH24:MI') AS "end"
       FROM business.working_hours WHERE staff_id = ANY($1::uuid[])`, [staff.map((s) => s.id)])).rows;

    for (let offset = -21; offset <= 7; offset++) {
      const date = now.plus({ days: offset }).startOf('day');
      for (const st of staff) {
        for (const w of workingHours.filter((h) => h.staff_id === st.id && h.weekday === date.weekday)) {
          let t = DateTime.fromISO(`${date.toISODate()}T${w.start}`, { zone: TZ });
          const end = DateTime.fromISO(`${date.toISODate()}T${w.end}`, { zone: TZ });
          while (t < end) {
            const service = pick(services);
            const finish = t.plus({ minutes: service.duration_minutes });
            if (finish > end) break;
            // About half of the time is booked; a bit busier on Fridays and Saturdays. Past ones get a final status.
            if (rand() < (date.weekday >= 5 ? 0.65 : 0.45)) {
              const customer = pick(CUSTOMERS);
              const r = rand();
              const status = offset < 0 || finish < now
                ? (r < 0.08 ? 'cancelled' : r < 0.18 ? 'no_show' : r < 0.9 ? 'completed' : 'confirmed')
                : (r < 0.05 ? 'cancelled' : 'confirmed');
              try {
                await db.query(
                  `INSERT INTO booking.bookings
                     (tenant_id, staff_id, service_id, customer_phone, customer_name, period, price_cents, status, source,
                      created_at, cancelled_at)
                   VALUES ($1, $2, $3, $4, $5, tstzrange($6, $7, '[)'), $8, $9::booking.booking_status, $10, $11,
                           CASE WHEN $9::text = 'cancelled' THEN $11::timestamptz END)`,
                  [tenantId, st.id, service.id, customer.phone, customer.name, t.toUTC().toISO(), finish.toUTC().toISO(),
                   service.price_cents, status, rand() < 0.75 ? 'online' : 'business',
                   DateTime.min(t.minus({ days: 1 + Math.floor(rand() * 5) }), now).toUTC().toISO()]);
                added++;
              } catch (e: any) {
                if (e.code !== '23P01') throw e; // a real booking already takes this time: skip it
              }
            }
            t = finish.plus({ minutes: rand() < 0.5 ? 0 : 15 });
          }
        }
      }
    }
  }

  console.log(added ? `  Added ${added} demo bookings (last 3 weeks and next week).` : '  Demo bookings: already there.');
  console.log('');
  console.log('  Dashboard: http://localhost:3001/dashboard');
  console.log(`    Owner login: 0600000001${staff[0] ? ` (works as ${staff[0].display_name})` : ''}`);
  if (staff[1]) console.log(`    Staff login: 0600000002 (${staff[1].display_name}, sees only his calendar)`);
  console.log('    The verification code is shown on the page in development.');
  console.log(`  Booking page: http://localhost:3001/${SLUG}`);
}

seed().catch((err) => {
  const hint = explainDatabaseError(err, config.databaseUrl);
  console.error(hint ? `\n${hint}\n` : err);
  process.exit(1);
});
