// The states the page can be in, as D1 would hold them.
import type { Rows } from '../src/model';
import { SERVICES } from '../src/services';

const at = (time: string) => Date.parse(`${time}Z`) / 1000;
export const NOW = at('2026-01-15T12:00:00');
const DAY = 86400;
const TODAY = at('2026-01-15T00:00:00');

type Results = Partial<Record<string, 'degraded' | 'outage' | null>>;

/** Ninety days of results with one bad day, one slow day, one day of maintenance and one gap, then today's results. */
function results(today: Results = {}, checkedAt = NOW - 60): Pick<Rows, 'services' | 'days'> {
  const day = { operational: 1440, degraded: 0, outage: 0, maintenance: 0 };
  return {
    services: SERVICES.map(({ id }) => ({
      id,
      status: today[id] === undefined ? 'operational' : today[id],
      checked_at: today[id] === null ? null : checkedAt,
    })),
    days: SERVICES.flatMap(({ id }, s) => {
      if (today[id] === null) return [];
      const days = Array.from({ length: 90 }, (_, ago) => ({
        day: TODAY - ago * DAY,
        ...day,
        ...(ago === 7 && id === 'email' && { operational: 1365, degraded: 75 }),
        ...(ago === 20 + s && s < 3 && { operational: 1420, outage: 20 }),
        ...(ago === 41 && { operational: 1380, maintenance: 60 }),
        ...(ago === 0 && today[id] && { operational: 700, [today[id]]: 20 }),
      }));
      return [{ service_id: id, days: JSON.stringify(days.filter((_, ago) => ago !== 60)) }];
    }),
  };
}

const older = {
  incident: {
    id: '2026-01-08-0f3a91c2',
    title: 'Slow sign-in codes',
    impact: 'degraded',
    components: '["email"]',
    resolved_at: at('2026-01-08T16:20:00'),
  },
  updates: [
    { state: 'resolved', message: 'Codes arrive on time again.', at: at('2026-01-08T16:20:00') },
    { state: 'investigating', message: 'Some sign-in codes arrive late.', at: at('2026-01-08T15:05:00') },
  ],
} as const;

const syncDelay = {
  incident: {
    id: '2026-01-15-5c1be07d',
    title: 'Delayed synchronization',
    impact: 'degraded',
    components: '["sync"]',
    resolved_at: null,
  },
  updates: [
    {
      state: 'identified',
      message: 'Changes reach other devices late. Nothing is lost, and devices catch up on their own.',
      at: at('2026-01-15T11:40:00'),
    },
    { state: 'investigating', message: 'We are looking into slow synchronization.', at: at('2026-01-15T11:20:00') },
  ],
} as const;

const serviceOutage = {
  incident: {
    id: '2026-01-15-a87d3e40',
    title: 'Account service unavailable',
    impact: 'outage',
    components: '["sign-in","sync","storage","email"]',
    resolved_at: null,
  },
  updates: [
    {
      state: 'investigating',
      message: 'Sign-in and synchronization fail. Your browsers keep your data and send their changes once it is back.',
      at: at('2026-01-15T11:50:00'),
    },
  ],
} as const;

const resolvedOutage = {
  incident: { ...serviceOutage.incident, resolved_at: at('2026-01-15T10:30:00') },
  updates: [
    {
      state: 'resolved',
      message: 'Sign-in and synchronization work again. Devices caught up on their own.',
      at: at('2026-01-15T10:30:00'),
    },
    { state: 'monitoring', message: 'A fix is in place and we are watching it.', at: at('2026-01-15T09:55:00') },
    { ...serviceOutage.updates[0], at: at('2026-01-15T09:10:00') },
  ],
} as const;

const maintenance = {
  incident: {
    id: '2026-01-15-77b0c9e1',
    title: 'Storage upgrade',
    impact: 'maintenance',
    components: '["storage"]',
    resolved_at: null,
  },
  updates: [
    { state: 'update', message: 'Restore points are paused until this is done.', at: at('2026-01-15T11:30:00') },
  ],
} as const;

type Posted = typeof older | typeof syncDelay | typeof serviceOutage | typeof resolvedOutage | typeof maintenance;

const state = (posted: Posted[], today?: Results, checkedAt?: number): Rows => ({
  ...results(today, checkedAt),
  incidents: posted.map(({ incident }) => incident),
  updates: posted.flatMap(({ incident, updates }) => updates.map((row) => ({ incident_id: incident.id, ...row }))),
  outages: [
    ...Object.entries(today ?? {}).flatMap(([service_id, status]) =>
      status ? [{ service_id, status, started_at: at('2026-01-15T11:41:00'), ended_at: null }] : [],
    ),
    ...['sign-in', 'sync'].map((service_id) => ({
      service_id,
      status: 'outage' as const,
      started_at: at('2025-12-25T03:10:00'),
      ended_at: at('2025-12-25T03:30:00'),
    })),
    {
      service_id: 'email',
      status: 'degraded',
      started_at: at('2026-01-08T15:01:00'),
      ended_at: at('2026-01-08T16:16:00'),
    },
  ],
});

const everyService = Object.fromEntries(SERVICES.map(({ id }) => [id, 'outage' as const]));

export const STATES = {
  healthy: state([older]),
  degraded: state([syncDelay, older], { sync: 'degraded' }),
  outage: state([serviceOutage, older], everyService),
  unknown: state([], { email: null }),
  stale: state([], {}, NOW - 7200),
  recovered: state([resolvedOutage, older]),
  maintenance: state([maintenance, older]),
} satisfies Record<string, Rows>;
