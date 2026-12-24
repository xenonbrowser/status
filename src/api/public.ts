import type { Context } from 'hono';
import type { Env, IncidentHistoryItem, Notice, NoticeUpdate, DailyUptime } from '../types';
import * as db from '../db';

const CACHE_TTL_SECONDS = 10;
const UPTIME_HISTORY_DAYS = 90;

async function withEdgeCache(c: Context<{ Bindings: Env }>, build: () => Promise<Response>): Promise<Response> {
  const cache = caches.default;
  const cacheKey = new Request(c.req.url, { method: 'GET' });
  const cached = await cache.match(cacheKey);
  if (cached) return cached;

  const response = await build();
  response.headers.set('Cache-Control', `public, max-age=${CACHE_TTL_SECONDS}`);
  c.executionCtx.waitUntil(cache.put(cacheKey, response.clone()));
  return response;
}

function monitorIncidentSummary(incident: IncidentHistoryItem) {
  return {
    id: `monitor-${incident.id}`,
    source: 'monitor' as const,
    title: `${incident.monitor_name} was unavailable`,
    severity: 'critical' as const,
    status: incident.resolved_at ? 'resolved' : 'investigating',
    started_at: incident.started_at,
    resolved_at: incident.resolved_at,
    monitor_id: incident.monitor_id,
    monitor_name: incident.monitor_name,
  };
}

function noticeSummary(notice: Notice) {
  return {
    id: notice.id,
    source: 'notice' as const,
    title: notice.message,
    severity: notice.severity,
    status: notice.resolved_at ? 'resolved' : (notice.updates?.[0]?.status ?? 'investigating'),
    started_at: notice.created_at,
    resolved_at: notice.resolved_at,
    monitor_id: null,
    monitor_name: null,
  };
}

const INCIDENT_GROUPING_TOLERANCE_SECONDS = 10 * 60;

function isManualOutage(notice: Notice): boolean {
  return notice.severity === 'critical' && !/^scheduled maintenance:/i.test(notice.message);
}

function isMonitorIncidentCoveredByNotice(
  incident: Pick<IncidentHistoryItem, 'started_at' | 'resolved_at'>,
  notice: Notice,
): boolean {
  if (!isManualOutage(notice)) return false;
  const incidentEnd = incident.resolved_at ?? Number.POSITIVE_INFINITY;
  const noticeEnd = notice.resolved_at ?? Number.POSITIVE_INFINITY;
  return (
    incident.started_at <= noticeEnd + INCIDENT_GROUPING_TOLERANCE_SECONDS &&
    incidentEnd >= notice.created_at - INCIDENT_GROUPING_TOLERANCE_SECONDS
  );
}

function isCoveredByManualOutage(
  incident: Pick<IncidentHistoryItem, 'started_at' | 'resolved_at'>,
  notices: Notice[],
): boolean {
  return notices.some((notice) => isMonitorIncidentCoveredByNotice(incident, notice));
}

function collapseDuplicateManualOutages(notices: Notice[]): Notice[] {
  const collapsed: Notice[] = [];
  for (const notice of [...notices].sort((a, b) => a.created_at - b.created_at)) {
    const existing = collapsed.find(
      (candidate) =>
        isManualOutage(candidate) &&
        isManualOutage(notice) &&
        candidate.message.trim().toLowerCase() === notice.message.trim().toLowerCase() &&
        isMonitorIncidentCoveredByNotice({ started_at: notice.created_at, resolved_at: notice.resolved_at }, candidate),
    );
    if (!existing) {
      collapsed.push({ ...notice, updates: notice.updates ? [...notice.updates] : undefined });
      continue;
    }
    if (notice.resolved_at === null || existing.resolved_at === null) {
      existing.resolved_at = null;
    } else {
      existing.resolved_at = Math.max(existing.resolved_at, notice.resolved_at);
    }
    if (notice.updates?.length) {
      const updates = [...(existing.updates ?? []), ...notice.updates];
      existing.updates = [...new Map(updates.map((update) => [update.id, update])).values()].sort(
        (a, b) => b.created_at - a.created_at,
      );
    }
  }
  return collapsed;
}

function legacyInitialStatus(notice: Notice): NoticeUpdate['status'] {
  if (/^scheduled maintenance:/i.test(notice.message)) return 'identified';
  if (notice.severity === 'critical') return 'investigating';
  return 'update';
}

function legacyInitialMessage(notice: Notice): string {
  if (/^scheduled maintenance:/i.test(notice.message)) {
    return 'Scheduled maintenance began.';
  }
  return notice.message;
}

function noticeWithStoredUpdates(notice: Notice, stored: NoticeUpdate[]): Notice {
  const updates: NoticeUpdate[] = [...stored];
  if (!updates.some((update) => update.created_at === notice.created_at)) {
    updates.push({
      id: `initial-${notice.id}`,
      notice_id: notice.id,
      status: legacyInitialStatus(notice),
      message: legacyInitialMessage(notice),
      created_at: notice.created_at,
    });
  }
  if (notice.resolved_at && !updates.some((update) => update.status === 'resolved')) {
    updates.push({
      id: `resolved-${notice.id}`,
      notice_id: notice.id,
      status: 'resolved',
      message: 'This incident has been resolved.',
      created_at: notice.resolved_at,
    });
  }
  updates.sort((a, b) => b.created_at - a.created_at);
  return { ...notice, updates };
}

async function noticeWithUpdates(database: D1Database, notice: Notice): Promise<Notice> {
  return noticeWithStoredUpdates(notice, await db.getNoticeUpdates(database, notice.id));
}

export async function getPublicIncidentHistory(c: Context<{ Bindings: Env }>) {
  return withEdgeCache(c, async () => {
    const slug = c.req.param('slug');
    if (!slug) return c.notFound();
    const page = await db.getStatusPage(c.env.DB, slug);
    if (!page) return c.notFound();

    const now = Math.floor(Date.now() / 1000);
    const incidentHistoryDays = page.incident_history_days ?? 30;
    const historySince = now - incidentHistoryDays * 86400;
    const sinceDay = Math.floor((now - (UPTIME_HISTORY_DAYS - 1) * 86400) / 86400) * 86400;
    const [incidents, rawNotices, monitors, storedUpdates] = await Promise.all([
      db.getIncidentHistory(c.env.DB, page.id, incidentHistoryDays, page.min_incident_duration_minutes ?? 0),
      db.getNoticeHistory(c.env.DB, page.id, incidentHistoryDays),
      db.getActiveStatusPageMonitors(c.env.DB, page.id),
      db.getNoticeUpdatesForHistory(c.env.DB, page.id, historySince),
    ]);
    const updatesByNotice = new Map<string, NoticeUpdate[]>();
    for (const update of storedUpdates) {
      const updates = updatesByNotice.get(update.notice_id) ?? [];
      updates.push(update);
      updatesByNotice.set(update.notice_id, updates);
    }
    const notices = rawNotices.map((notice) => noticeWithStoredUpdates(notice, updatesByNotice.get(notice.id) ?? []));
    const groupedNotices = collapseDuplicateManualOutages(notices);
    const dailyUptime = await db.getPageDailyUptime(c.env.DB, page.id, sinceDay);
    const uptimeByMonitor = new Map<string, DailyUptime[]>();
    for (const day of dailyUptime) {
      const days = uptimeByMonitor.get(day.monitor_id) ?? [];
      days.push(day);
      uptimeByMonitor.set(day.monitor_id, days);
    }
    const uptime = monitors.map((monitor) => ({
      id: monitor.id,
      name: monitor.name,
      days: uptimeByMonitor.get(monitor.id) ?? [],
    }));
    const summaries = [
      ...incidents.filter((incident) => !isCoveredByManualOutage(incident, groupedNotices)).map(monitorIncidentSummary),
      ...groupedNotices.map(noticeSummary),
    ].sort((a, b) => b.started_at - a.started_at);

    return c.json({
      page,
      incidents,
      notices: groupedNotices,
      incident_summaries: summaries,
      uptime,
      window_days: incidentHistoryDays,
      uptime_days: UPTIME_HISTORY_DAYS,
      generated_at: Date.now(),
    });
  });
}

export async function getPublicIncident(
  c: Context<{ Bindings: Env }>,
  slugOverride?: string,
  incidentIdOverride?: string,
) {
  return withEdgeCache(c, async () => {
    const slug = slugOverride ?? c.req.param('slug');
    const publicId = incidentIdOverride ?? c.req.param('incidentId');
    if (!slug || !publicId) return c.notFound();
    const page = await db.getStatusPage(c.env.DB, slug);
    if (!page) return c.notFound();

    if (publicId.startsWith('monitor-')) {
      const incidentId = Number(publicId.slice('monitor-'.length));
      if (!Number.isInteger(incidentId)) return c.notFound();
      const incident = await db.getIncidentHistoryItem(c.env.DB, page.id, incidentId);
      if (!incident) return c.notFound();
      const updates = [
        ...(incident.resolved_at
          ? [
              {
                id: `resolved-${incident.id}`,
                status: 'resolved',
                message: `${incident.monitor_name} recovered and is operating normally.`,
                created_at: incident.resolved_at,
              },
            ]
          : []),
        {
          id: `initial-${incident.id}`,
          status: 'investigating',
          message: incident.trigger_error
            ? `Automated monitoring detected that ${incident.monitor_name} was unavailable: ${incident.trigger_error}`
            : `Automated monitoring detected that ${incident.monitor_name} was unavailable.`,
          created_at: incident.started_at,
        },
      ];
      return c.json({
        page,
        incident: {
          ...monitorIncidentSummary(incident),
          updates,
          affected_components: [incident.monitor_name],
        },
        generated_at: Date.now(),
      });
    }

    const notice = await db.getNotice(c.env.DB, page.id, publicId);
    if (!notice) return c.notFound();
    const enriched = await noticeWithUpdates(c.env.DB, notice);
    const monitors = await db.getActiveStatusPageMonitors(c.env.DB, page.id);
    return c.json({
      page,
      incident: {
        ...noticeSummary(enriched),
        updates: enriched.updates,
        affected_components:
          enriched.severity === 'critical' && !/^scheduled maintenance:/i.test(enriched.message)
            ? monitors.map((monitor) => monitor.name)
            : [],
      },
      generated_at: Date.now(),
    });
  });
}

export async function getPublicStatusPage(c: Context<{ Bindings: Env }>) {
  return withEdgeCache(c, () => buildPublicStatusPage(c));
}

async function buildPublicStatusPage(c: Context<{ Bindings: Env }>): Promise<Response> {
  const slug = c.req.param('slug');
  if (!slug) return c.notFound();
  const page = await db.getStatusPage(c.env.DB, slug);
  if (!page) return c.notFound();

  const monitors = await db.getActiveStatusPageMonitors(c.env.DB, page.id);
  const minDurationMinutes = page.min_incident_duration_minutes ?? 0;
  const now = Math.floor(Date.now() / 1000);
  const bucketSize = db.UPTIME_BUCKET_SECONDS;
  const bucketCount = (30 * 86400) / bucketSize;
  const bucketWindowStart = Math.floor((now - 30 * 86400) / bucketSize) * bucketSize;

  const monitorsWithData = await Promise.all(
    monitors.map(async (monitor) => {
      const [latest, incidents, uptime, latencyBuckets, bucketSpans] = await Promise.all([
        db.getLatestCheck(c.env.DB, monitor.id),
        db.getIncidents(c.env.DB, monitor.id, 5, minDurationMinutes),
        db.getUptimeBucketsAndSummary(c.env.DB, monitor.id, bucketWindowStart, bucketSize, bucketCount),
        page.show_latency ? db.getLatencyBucketsAgg(c.env.DB, monitor.id, now - 86400) : Promise.resolve(null),
        db.getIncidentSpans(c.env.DB, monitor.id, bucketWindowStart, minDurationMinutes),
      ]);

      return {
        id: monitor.id,
        name: monitor.name,
        current_status: latest ? (latest.ok ? (latest.degraded ? 'degraded' : 'up') : 'down') : 'unknown',
        uptime_30d: uptime.uptime30,
        uptime_7d: uptime.uptime7,
        latency_ms: latest?.latency_ms ?? null,
        incidents,
        buckets: buildUptimeBuckets(uptime.bins, bucketSpans, bucketWindowStart, bucketSize),
        latency_24h: latencyBuckets,
      };
    }),
  );

  const activeNotices = await db.getActiveNotices(c.env.DB, page.id);
  const notices = collapseDuplicateManualOutages(
    await Promise.all(activeNotices.map((notice) => noticeWithUpdates(c.env.DB, notice))),
  );
  const automaticIncidents = monitorsWithData.flatMap((monitor) =>
    monitor.incidents
      .filter((incident) => incident.resolved_at === null)
      .filter((incident) => !isCoveredByManualOutage(incident, notices))
      .map((incident) => ({
        id: `monitor-${incident.id}`,
        source: 'monitor',
        title: `${monitor.name} is unavailable`,
        severity: 'critical',
        status: 'investigating',
        started_at: incident.started_at,
        resolved_at: null,
        updates: [
          {
            id: `initial-${incident.id}`,
            status: 'investigating',
            message: incident.trigger_error
              ? `Automated monitoring detected an outage: ${incident.trigger_error}`
              : 'Automated monitoring detected an outage.',
            created_at: incident.started_at,
          },
        ],
      })),
  );
  const activeIncidents = [
    ...notices.map((notice) => ({ ...noticeSummary(notice), updates: notice.updates })),
    ...automaticIncidents,
  ].sort((a, b) => b.started_at - a.started_at);

  return c.json({
    page,
    monitors: monitorsWithData,
    notices,
    active_incidents: activeIncidents,
    generated_at: Date.now(),
  });
}

function buildUptimeBuckets(
  bins: Array<{ hasAny: boolean; hasDegraded: boolean }>,
  incidentSpans: Array<{ started_at: number; resolved_at: number | null }>,
  start: number,
  bucketSize: number,
): string[] {
  return bins.map((bin, i) => {
    if (!bin.hasAny) return 'unknown';
    const bucketStart = start + i * bucketSize;
    const bucketEnd = bucketStart + bucketSize;
    const hasDownIncident = incidentSpans.some(
      (span) => span.started_at < bucketEnd && (span.resolved_at === null || span.resolved_at > bucketStart),
    );
    if (hasDownIncident) return 'down';
    if (bin.hasDegraded) return 'degraded';
    return 'up';
  });
}
