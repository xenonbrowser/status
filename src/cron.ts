import { callAgent } from './agent';
import { sendAlerts } from './alerts';
import { checkServices, type HealthRun } from './checks';
import type { Env } from './env';
import { HISTORY } from './model';
import { CHECKED_SERVICES, CHECKS, STALE_AFTER, URL_MINUTES } from './services';

const DAY = 86400;
/** Seconds. The service's token lasts an hour, and so does the file a check leaves behind. */
const RUN_LASTS = 1800;

const endOutage = (db: D1Database, serviceId: string, now: number) =>
  // An outage Cowtail never heard of needs no alert once it is over.
  db
    .prepare(
      `UPDATE outages SET ended_at = ?, alert = CASE alert WHEN 'new' THEN 'closed' ELSE alert END
       WHERE service_id = ? AND ended_at IS NULL`,
    )
    .bind(now, serviceId);

const openOutage = (db: D1Database, serviceId: string, status: string, detail: string | null, now: number) =>
  db
    .prepare('INSERT OR IGNORE INTO outages (service_id, status, detail, started_at) VALUES (?, ?, ?, ?)')
    .bind(serviceId, status, detail, now);

/** Runs every minute: checks the services, stores the results, opens and ends outages, then sends any alert due. */
export async function runChecks(env: Env, now: number): Promise<void> {
  const db = env.DB;
  const [openRows, maintenanceRows, runRows] = await db.batch<{ service_id: string; status: string; run: string }>([
    db.prepare('SELECT service_id, status FROM outages WHERE ended_at IS NULL'),
    db.prepare(
      `SELECT value AS service_id FROM incidents, json_each(components)
       WHERE resolved_at IS NULL AND impact = 'maintenance'`,
    ),
    db.prepare('SELECT run FROM health_run WHERE at > ?').bind(now - RUN_LASTS),
  ]);
  const open = new Map(openRows.results.map((row) => [row.service_id, row.status]));
  const inMaintenance = new Set(maintenanceRows.results.map((row) => row.service_id));
  const minute = Math.floor(now / 60);

  const alreadyDown = new Set([...open].flatMap(([id, status]) => (status === 'outage' ? [id] : [])));
  const before = runRows.results.length ? (JSON.parse(runRows.results[0].run) as HealthRun) : null;
  const urls = open.size > 0 || minute % URL_MINUTES === 0;
  const { results, run } = await checkServices(CHECKED_SERVICES, alreadyDown, urls, env.HEALTH_KEY, before);

  // One batch, because each call to D1 costs processing time whatever its size.
  const statements: D1PreparedStatement[] = [];
  if (run !== before)
    statements.push(
      db.prepare('INSERT OR REPLACE INTO health_run (id, run, at) VALUES (1, ?, ?)').bind(JSON.stringify(run), now),
    );
  for (const [id, { status, detail }] of results) {
    const known = status !== 'unknown';
    statements.push(
      db
        .prepare(
          `INSERT INTO services (id, tracked_since, status, checked_at, detail) VALUES (?, ?, ?, ?, ?)
           ON CONFLICT (id) DO UPDATE SET status = COALESCE(excluded.status, status),
             checked_at = COALESCE(excluded.checked_at, checked_at), detail = excluded.detail`,
        )
        .bind(id, now, known ? status : null, known ? now : null, detail),
    );
    if (!known) continue;

    const column = inMaintenance.has(id) ? 'maintenance' : status;
    statements.push(
      db
        .prepare(
          `INSERT INTO uptime_days (service_id, day, ${column}) VALUES (?, ?, 1)
           ON CONFLICT (service_id, day) DO UPDATE SET ${column} = ${column} + 1`,
        )
        .bind(id, now - (now % DAY)),
    );
    // Failures are expected during maintenance.
    if (status !== 'operational' && inMaintenance.has(id)) continue;
    if ((open.get(id) ?? 'operational') === status) continue;
    if (open.has(id)) statements.push(endOutage(db, id, now));
    if (status !== 'operational') statements.push(openOutage(db, id, status, detail, now));
  }
  const anyKnown = [...results.values()].some((result) => result.status !== 'unknown');
  for (const id of open.keys())
    // The checks work again, or the service left the list or was paused.
    if (id === CHECKS ? anyKnown : !results.has(id)) statements.push(endOutage(db, id, now));

  if (minute % 1440 === 0) {
    statements.push(
      db.prepare('DELETE FROM uptime_days WHERE day < ?').bind(now - HISTORY),
      db.prepare('DELETE FROM outages WHERE ended_at < ?').bind(now - HISTORY),
    );
  }
  if (statements.length) await db.batch(statements);
  // An outage that is due for an agent was open before this run, so a healthy minute costs no query.
  await Promise.all([sendAlerts(env), open.size && callAgent(env, now)]);
}

/**
 * Runs every 15 minutes in an invocation of its own, so it still reports when the job above cannot finish. It opens an
 * outage for each service without a recent result, or a single one when no service has any.
 */
export async function runStaleCheck(env: Env, now: number): Promise<void> {
  const db = env.DB;
  const seen = await db.batch<{ id: string; stale: number; detail: string | null }>([
    // Starts the clock for a service that no check has reached yet.
    ...CHECKED_SERVICES.map(({ id }) =>
      db.prepare('INSERT OR IGNORE INTO services (id, tracked_since) VALUES (?, ?)').bind(id, now),
    ),
    db
      .prepare('SELECT id, COALESCE(checked_at, tracked_since) < ? AS stale, detail FROM services')
      .bind(now - STALE_AFTER),
  ]);
  const checked = new Set(CHECKED_SERVICES.map((service) => service.id));
  const services = seen.at(-1)!.results.filter((row) => checked.has(row.id));
  const stale = services.filter((row) => row.stale);
  if (stale.length && stale.length === services.length) {
    await openOutage(db, CHECKS, 'outage', stale[0].detail, now).run();
  } else if (stale.length) {
    await db.batch(stale.map(({ id, detail }) => openOutage(db, id, 'unknown', detail, now)));
  }
  await Promise.all([sendAlerts(env), callAgent(env, now)]);
}
