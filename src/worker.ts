import { Hono } from 'hono';
import type { Context } from 'hono';
import { cors } from 'hono/cors';
import type { Env } from './types';
import * as db from './db';
import * as monitorsApi from './api/monitors';
import * as pagesApi from './api/pages';
import * as noticesApi from './api/notices';
import { uploadLogo, deleteLogo } from './api/upload';
import { getPublicStatusPage, getPublicIncidentHistory, getPublicIncident } from './api/public';
import { getStatusPageRSS, buildStatusPageRSS } from './api/rss';
import { runCronJob } from './cron';
import { runHealthCheck } from './health';
import { renderAdmin } from './html/admin';
import { renderStatusPage } from './html/status';
import { renderHistoryPage } from './html/history';
import { renderIncidentPage } from './html/incident';

const app = new Hono<{ Bindings: Env }>();

function noCacheHtml(c: Context<{ Bindings: Env }>, html: string) {
  c.header('Cache-Control', 'no-cache, max-age=0, must-revalidate');
  return c.html(html);
}

// ── Custom domain routing ────────────────────────────────────────────────────
app.use('*', async (c, next) => {
  const url = new URL(c.req.url);
  if (!url.hostname.endsWith('.workers.dev')) {
    if (url.pathname === '/') {
      const page = await db.getStatusPageByDomain(c.env.DB, url.hostname);
      if (page) return noCacheHtml(c, renderStatusPage(page.slug, true));
    }
    if (url.pathname === '/history') {
      const page = await db.getStatusPageByDomain(c.env.DB, url.hostname);
      if (page) return noCacheHtml(c, renderHistoryPage(page.slug, true));
    }
    const incidentDataMatch = url.pathname.match(/^\/incidents\/([^/]+)\/data$/);
    if (incidentDataMatch) {
      const page = await db.getStatusPageByDomain(c.env.DB, url.hostname);
      if (page) return getPublicIncident(c, page.slug, decodeURIComponent(incidentDataMatch[1]));
    }
    const incidentMatch = url.pathname.match(/^\/incidents\/([^/]+)$/);
    if (incidentMatch) {
      const page = await db.getStatusPageByDomain(c.env.DB, url.hostname);
      if (page) return noCacheHtml(c, renderIncidentPage(page.slug, decodeURIComponent(incidentMatch[1]), true));
    }
    if (url.pathname === '/rss') {
      const page = await db.getStatusPageByDomain(c.env.DB, url.hostname);
      if (page) return buildStatusPageRSS(c, page.slug);
    }
  }
  return next();
});

// ── Auth middleware (API routes only) ────────────────────────────────────────
app.use('/api/*', cors());
app.use('/api/*', async (c, next) => {
  const key = c.req.header('X-API-Key');
  if (!key || key !== c.env.API_KEY) {
    return c.json({ error: 'Unauthorized' }, 401);
  }
  await next();
});

// ── Monitor API ──────────────────────────────────────────────────────────────
app.get('/api/monitors', monitorsApi.listMonitors);
app.post('/api/monitors', monitorsApi.createMonitor);
app.put('/api/monitors/:id', monitorsApi.updateMonitor);
app.delete('/api/monitors/:id', monitorsApi.deleteMonitor);
app.get('/api/monitors/:id/checks', monitorsApi.getMonitorChecks);

// ── Status Page API ──────────────────────────────────────────────────────────
app.get('/api/pages', pagesApi.listPages);
app.post('/api/pages', pagesApi.createPage);
app.put('/api/pages/:id', pagesApi.updatePage);
app.delete('/api/pages/:id', pagesApi.deletePage);
app.get('/api/pages/:id/monitors', pagesApi.getPageMonitors);
app.post('/api/pages/:id/monitors', pagesApi.addMonitorToPage);
app.delete('/api/pages/:id/monitors/:monitorId', pagesApi.removeMonitorFromPage);

// ── Notices API ──────────────────────────────────────────────────────────────
app.get('/api/pages/:id/notices', noticesApi.listNotices);
app.post('/api/pages/:id/notices', noticesApi.createNotice);
app.post('/api/pages/:id/notices/:noticeId/updates', noticesApi.createNoticeUpdate);
app.put('/api/pages/:id/notices/:noticeId/resolve', noticesApi.resolveNotice);
app.delete('/api/pages/:id/notices/:noticeId', noticesApi.deleteNotice);

// ── Logo upload API ──────────────────────────────────────────────────────────
app.post('/api/pages/:id/logo', uploadLogo);
app.delete('/api/pages/:id/logo', deleteLogo);

// ── Public routes (no auth) ──────────────────────────────────────────────────
app.get('/assets/*', async (c, next) => {
  if (!c.env.ASSETS) return next();
  const key = c.req.path.replace('/assets/', '');
  const obj = await c.env.ASSETS.get(key);
  if (!obj) return c.notFound();
  return new Response(obj.body, {
    headers: {
      'Content-Type': obj.httpMetadata?.contentType ?? 'application/octet-stream',
      'Cache-Control': 'public, max-age=31536000, immutable',
    },
  });
});

app.get('/status/:slug/data', getPublicStatusPage);
app.get('/status/:slug/history/data', getPublicIncidentHistory);
app.get('/status/:slug/incidents/:incidentId/data', (c) => getPublicIncident(c));
app.get('/status/:slug/incidents/:incidentId', async (c) => {
  const page = await db.getStatusPage(c.env.DB, c.req.param('slug'));
  if (!page) return c.notFound();
  return noCacheHtml(c, renderIncidentPage(page.slug, c.req.param('incidentId')));
});
app.get('/status/:slug/history', async (c) => {
  const page = await db.getStatusPage(c.env.DB, c.req.param('slug'));
  if (!page) return c.notFound();
  return noCacheHtml(c, renderHistoryPage(page.slug));
});
app.get('/status/:slug/rss', getStatusPageRSS);
app.get('/status/:slug', async (c) => {
  const page = await db.getStatusPage(c.env.DB, c.req.param('slug'));
  if (!page) return c.notFound();
  return noCacheHtml(c, renderStatusPage(page.slug));
});
app.get('/', (c) => noCacheHtml(c, renderAdmin(!!c.env.ASSETS)));

export default {
  fetch: app.fetch,
  async scheduled(event: ScheduledEvent, env: Env, ctx: ExecutionContext) {
    // Two independent cron triggers fire into this same handler (see
    // wrangler.jsonc) — each is its own Worker invocation with its own CPU
    // budget, so the health check can never add cost to a check-loop tick.
    if (event.cron === '*/15 * * * *') {
      ctx.waitUntil(runHealthCheck(env));
    } else {
      ctx.waitUntil(runCronJob(env));
    }
  },
};
