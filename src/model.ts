// What the public pages show. This file never reads a check's address or raw error.
import { SERVICES, STALE_AFTER, type Service } from './services';

const DAY = 86400;
export const HISTORY_DAYS = 90;
export const HISTORY = HISTORY_DAYS * DAY;
/** The front page lists a resolved incident this long. */
const RECENT = 14 * DAY;
/** The headline says that services have recovered this long after an incident. */
const RECOVERED = DAY;

export const IMPACTS = { degraded: 'Degraded', outage: 'Outage', maintenance: 'Maintenance' };
export const STATES = {
  investigating: 'Investigating',
  identified: 'Identified',
  monitoring: 'Monitoring',
  update: 'Update',
  resolved: 'Resolved',
};

export type Status = 'unknown' | 'operational' | 'maintenance' | 'degraded' | 'outage';
export type Impact = keyof typeof IMPACTS;
export type UpdateState = keyof typeof STATES;
export type Overall = 'healthy' | 'degraded' | 'partial' | 'outage' | 'unknown' | 'recovered' | 'maintenance';

export interface DayCounts {
  operational: number;
  degraded: number;
  outage: number;
  maintenance: number;
}

export interface Day extends DayCounts {
  day: number;
}

/** What D1 holds, in seconds since 1970. */
export interface Rows {
  services: { id: string; status: Status | null; checked_at: number | null }[];
  /** One row per service. `days` is a JSON list of `Day`. */
  days: { service_id: string; days: string }[];
  incidents: { id: string; title: string; impact: Impact; components: string; resolved_at: number | null }[];
  updates: { incident_id: string; state: UpdateState; message: string; at: number }[];
  outages: { service_id: string; status: 'outage' | 'degraded'; started_at: number; ended_at: number | null }[];
}

export interface Incident {
  id: string;
  title: string;
  impact: Impact;
  components: string[];
  resolvedAt: number | null;
  /** Newest first. */
  updates: { at: number; state: UpdateState; message: string }[];
}

export interface Outage {
  services: string[];
  status: 'outage' | 'degraded';
  startedAt: number;
  endedAt: number | null;
}

export interface View {
  now: number;
  /** The latest check, or null before the first. */
  checkedAt: number | null;
  stale: boolean;
  overall: Overall;
  services: (Service & { status: Status; checkedAt: number | null; days: Day[] })[];
  /** Newest first. */
  incidents: Incident[];
  recentIncidents: Incident[];
  /** What the checks found by themselves, newest first. Services that failed together are one entry. */
  outages: Outage[];
}

const severity: Record<Status, number> = { unknown: 0, operational: 1, maintenance: 1, degraded: 2, outage: 3 };

/** Reads the last 90 days. */
export async function readRows(db: D1Database, now: number): Promise<Rows> {
  const since = now - HISTORY;
  const listed = 'resolved_at IS NULL OR resolved_at >= ?';
  const [services, days, incidents, updates, outages] = await db.batch([
    db.prepare('SELECT id, status, checked_at FROM services'),
    // Packed into five rows, because D1 spends far longer turning 450 rows into objects than parsing this.
    db
      .prepare(
        `SELECT service_id, json_group_array(json_object('day', day, 'operational', operational, 'degraded', degraded,
           'outage', outage, 'maintenance', maintenance)) AS days
         FROM uptime_days WHERE day > ? GROUP BY service_id`,
      )
      .bind(since),
    db.prepare(`SELECT * FROM incidents WHERE ${listed}`).bind(since),
    db
      .prepare(
        `SELECT incident_id, state, message, at FROM incident_updates
         WHERE incident_id IN (SELECT id FROM incidents WHERE ${listed}) ORDER BY at DESC, id DESC`,
      )
      .bind(since),
    db
      .prepare(
        `SELECT service_id, status, started_at, ended_at FROM outages
         WHERE status IN ('outage', 'degraded') AND (ended_at IS NULL OR ended_at >= ?)
         ORDER BY started_at DESC LIMIT 500`,
      )
      .bind(since),
  ]);
  return {
    services: services.results,
    days: days.results,
    incidents: incidents.results,
    updates: updates.results,
    outages: outages.results,
  } as Rows;
}

/** Reads one incident however old it is, and nothing else, so an address that names none costs nothing. */
export async function readIncident(db: D1Database, id: string): Promise<Incident | undefined> {
  const [incidents, updates] = await db.batch([
    db.prepare('SELECT * FROM incidents WHERE id = ?').bind(id),
    db
      .prepare(
        'SELECT incident_id, state, message, at FROM incident_updates WHERE incident_id = ? ORDER BY at DESC, id DESC',
      )
      .bind(id),
  ]);
  return toIncidents(incidents.results as Rows['incidents'], updates.results as Rows['updates'])[0];
}

function toIncidents(incidents: Rows['incidents'], updateRows: Rows['updates']): Incident[] {
  const updates = Map.groupBy(updateRows, (update) => update.incident_id);
  return incidents
    .map(({ id, title, impact, components, resolved_at }) => ({
      id,
      title,
      impact,
      components: JSON.parse(components) as string[],
      resolvedAt: resolved_at,
      updates: (updates.get(id) ?? []).map(({ at, state, message }) => ({ at, state, message })),
    }))
    .sort((a, b) => b.updates[0].at - a.updates[0].at);
}

export function toView(rows: Rows, now: number): View {
  const incidents = toIncidents(rows.incidents, rows.updates);
  const open = incidents.filter((incident) => incident.resolvedAt === null);

  const results = new Map(rows.services.map((row) => [row.id, row]));
  const days = new Map(rows.days.map((row) => [row.service_id, JSON.parse(row.days) as Day[]]));
  const services = SERVICES.map((service) => {
    const { status: last = null, checked_at: checkedAt = null } = results.get(service.id) ?? {};
    let status: Status = last && checkedAt && now - checkedAt <= STALE_AFTER ? last : 'unknown';
    const impacts = open.flatMap((incident) => (incident.components.includes(service.id) ? [incident.impact] : []));
    // Planned work explains a failing check. Any other incident can only make a status worse.
    if (impacts.includes('maintenance')) status = 'maintenance';
    for (const impact of impacts) if (severity[impact] > severity[status]) status = impact;
    return { ...service, status, checkedAt, days: days.get(service.id) ?? [] };
  });

  const checkedAt = Math.max(0, ...services.map((service) => service.checkedAt ?? 0)) || null;
  const known = new Set(SERVICES.map((service) => service.id));
  const outages = Map.groupBy(
    rows.outages.filter((row) => known.has(row.service_id)),
    (row) => `${row.status} ${row.started_at} ${row.ended_at}`,
  );
  return {
    now,
    checkedAt,
    stale: !checkedAt || now - checkedAt > STALE_AFTER,
    overall: overall(
      services.map((service) => service.status),
      incidents.some(({ resolvedAt }) => resolvedAt !== null && now - resolvedAt <= RECOVERED),
    ),
    services,
    incidents,
    recentIncidents: incidents.filter(({ resolvedAt }) => resolvedAt === null || now - resolvedAt <= RECENT),
    outages: [...outages.values()].map((group) => ({
      services: SERVICES.flatMap(({ id }) => (group.some((row) => row.service_id === id) ? [id] : [])),
      status: group[0].status,
      startedAt: group[0].started_at,
      endedAt: group[0].ended_at,
    })),
  };
}

function overall(statuses: Status[], recovered: boolean): Overall {
  if (statuses.every((status) => status === 'outage')) return 'outage';
  if (statuses.includes('outage')) return 'partial';
  if (statuses.includes('degraded')) return 'degraded';
  if (statuses.includes('unknown')) return 'unknown';
  if (statuses.includes('maintenance')) return 'maintenance';
  return recovered ? 'recovered' : 'healthy';
}

/** The share of checks that did not fail, leaving out maintenance. Null without any such check. */
export function uptime(days: DayCounts[]): number | null {
  const sum = (key: keyof DayCounts) => days.reduce((total, day) => total + day[key], 0);
  const failed = sum('outage');
  const total = sum('operational') + sum('degraded') + failed;
  return total ? (total - failed) / total : null;
}

const iso = (seconds: number) => new Date(seconds * 1000).toISOString();

/** The public feed, served as /status.json. Every field is listed here. `generatedAt` is the latest check's time. */
export function toFeed(view: View) {
  return {
    version: 1,
    generatedAt: view.checkedAt && iso(view.checkedAt),
    components: view.services.map(({ id, status, checkedAt }) => ({
      id,
      status,
      checkedAt: checkedAt && iso(checkedAt),
    })),
    incidents: view.recentIncidents.map(({ id, title, impact, components, updates }) => ({
      id,
      title,
      impact,
      components,
      updates: updates.map(({ at, state, message }) => ({ at: iso(at), state, message })),
    })),
  };
}

const timeFormat = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'UTC',
  day: 'numeric',
  month: 'short',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});
const dateFormat = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'UTC',
  day: 'numeric',
  month: 'short',
  year: 'numeric',
});

export const formatTime = (seconds: number) => `${timeFormat.format(seconds * 1000)} UTC`;
export const formatDate = (seconds: number) => dateFormat.format(seconds * 1000);
