import { Hono, type Context } from 'hono';
import { getCookie, setCookie } from 'hono/cookie';
import { csrf } from 'hono/csrf';
import { sha256 } from 'hono/utils/crypto';
import { timingSafeEqual } from 'hono/utils/buffer';
import { runChecks, runStaleCheck } from './cron';
import type { Env } from './env';
import {
  adminPage,
  draftOf,
  historyPage,
  homePage,
  incidentFormPage,
  incidentPage,
  notFoundPage,
  rss,
  signInPage,
  type ServiceDetail,
} from './html';
import { deleteIncident, postIncident, refuse, type Draft } from './incidents';
import { answerMcp } from './mcp';
import { readIncident, readRows, toFeed, toView } from './model';

type C = Context<{ Bindings: Env }>;
const app = new Hono<{ Bindings: Env }>();

const seconds = () => Math.floor(Date.now() / 1000);
const readView = async (c: C) => {
  const now = seconds();
  return toView(await readRows(c.env.DB, now), now);
};

app.use(async (c, next) => {
  await next();
  const headers = {
    'Content-Security-Policy': `default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; font-src 'self'; connect-src 'none'; object-src 'none'; base-uri 'none'; form-action ${c.req.path.startsWith('/admin') ? "'self'" : "'none'"}; frame-ancestors 'none'`,
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'no-referrer',
    'Permissions-Policy':
      'accelerometer=(), autoplay=(), camera=(), display-capture=(), geolocation=(), gyroscope=(), magnetometer=(), microphone=(), midi=(), payment=(), usb=()',
    'Strict-Transport-Security': 'max-age=31536000',
  };
  for (const [name, value] of Object.entries(headers)) c.header(name, value);
});

// --- public ----------------------------------------------------------------

/** Every public response goes through here, so many readers cost one read of the database per half minute. */
async function shared(c: C, respond: () => Promise<Response>): Promise<Response> {
  const key = cacheKey(c, c.req.path);
  const hit = await caches.default.match(key);
  // A cached response's headers cannot be changed, so this copies it.
  const response = hit ? new Response(hit.body, hit) : await respond();
  if (response.ok) {
    // Set on a cached copy too: Cloudflare hands it back with the zone's browser cache time, which is hours.
    response.headers.set('Cache-Control', 'public, max-age=30');
    if (!hit) c.executionCtx.waitUntil(caches.default.put(key, response.clone()));
  }
  return response;
}

// Without the query, which no page reads and which would let a reader skip the cache.
const cacheKey = (c: C, path: string) => new URL(path, c.req.url).href;

/** Shows an admin change at once here. Other Cloudflare locations follow when their copy expires. */
const forget = (c: C, id: string) =>
  Promise.all(
    ['/', '/history', '/status.json', '/rss', `/incidents/${id}`].map((path) =>
      caches.default.delete(cacheKey(c, path)),
    ),
  );

/** The one way an incident reaches the public page, from the admin form and from an agent. */
async function publish(c: C, draft: Draft, id?: string): Promise<{ id: string } | { refusal: string }> {
  const refusal = refuse(draft);
  if (refusal) return { refusal };
  const posted = await postIncident(c.env.DB, draft, seconds(), id);
  await forget(c, posted);
  return { id: posted };
}

app.get('/', (c) => shared(c, async () => c.html(homePage(await readView(c)))));
app.get('/history', (c) => shared(c, async () => c.html(historyPage(await readView(c)))));
app.get('/incidents/:id', (c) =>
  shared(c, async () => {
    const incident = await readIncident(c.env.DB, c.req.param('id'));
    return incident ? c.html(incidentPage(incident)) : c.notFound();
  }),
);
app.get('/status.json', (c) =>
  shared(c, async () => c.json(toFeed(await readView(c)), 200, { 'Access-Control-Allow-Origin': '*' })),
);
app.get('/rss', (c) =>
  shared(c, async () => c.body(rss(await readView(c)), 200, { 'Content-Type': 'application/rss+xml; charset=utf-8' })),
);
app.notFound((c) => c.html(notFoundPage(), 404));

// --- admin -----------------------------------------------------------------

const COOKIE = 'status-admin';
/** The cookie proves knowledge of the key without holding it. A new key ends every session. */
const sessionFor = async (key: string) => (await sha256(`xenon-status-admin:${key}`))!;

app.use('/admin/*', csrf(), async (c, next) => {
  c.header('Cache-Control', 'no-store');
  c.header('X-Robots-Tag', 'noindex');
  if (!c.env.ADMIN_KEY) return c.html(signInPage('No admin key is set on the server.'), 503);
  if (c.req.path === '/admin/session') return next();
  const session = getCookie(c, COOKIE);
  if (!session || !(await timingSafeEqual(session, await sessionFor(c.env.ADMIN_KEY))))
    return c.html(signInPage(), 401);
  return next();
});

const cookieOptions = { path: '/admin', httpOnly: true, secure: true, sameSite: 'Strict' } as const;

app.post('/admin/session', async (c) => {
  const { key } = await c.req.parseBody();
  if (typeof key !== 'string' || !(await timingSafeEqual(key, c.env.ADMIN_KEY)))
    return c.html(signInPage('That key is not right.'), 401);
  setCookie(c, COOKIE, await sessionFor(key), { ...cookieOptions, maxAge: 30 * 86400 });
  return c.redirect('/admin', 303);
});
app.post('/admin/session/end', (c) => {
  setCookie(c, COOKIE, '', { ...cookieOptions, maxAge: 0 });
  return c.redirect('/admin', 303);
});

const readDetails = async (c: C) =>
  (await c.env.DB.prepare('SELECT id, detail FROM services').all<ServiceDetail>()).results;

app.get('/admin', async (c) => {
  return c.html(adminPage(await readView(c), await readDetails(c)));
});

app.get('/admin/incidents/new', (c) =>
  c.html(
    incidentFormPage({ title: '', impact: 'degraded', components: [], state: 'investigating', message: '' }, null),
  ),
);
app.get('/admin/incidents/:id', async (c) => {
  const incident = await readIncident(c.env.DB, c.req.param('id'));
  return incident ? c.html(incidentFormPage(draftOf(incident), null, incident)) : c.notFound();
});

app.post('/admin/incidents', async (c) => {
  const draft = await readDraft(c);
  const result = await publish(c, draft);
  if ('refusal' in result) return c.html(incidentFormPage(draft, result.refusal), 422);
  return c.redirect('/admin', 303);
});
app.post('/admin/incidents/:id', async (c) => {
  const incident = await readIncident(c.env.DB, c.req.param('id'));
  if (!incident) return c.notFound();
  const draft = await readDraft(c);
  const result = await publish(c, draft, incident.id);
  if ('refusal' in result) return c.html(incidentFormPage(draft, result.refusal, incident), 422);
  return c.redirect('/admin', 303);
});
app.post('/admin/incidents/:id/delete', async (c) => {
  await deleteIncident(c.env.DB, c.req.param('id'));
  await forget(c, c.req.param('id'));
  return c.redirect('/admin', 303);
});

async function readDraft(c: C): Promise<Draft> {
  const form = await c.req.formData();
  const text = (name: string) => String(form.get(name) ?? '').trim();
  return {
    title: text('title'),
    impact: text('impact'),
    components: form.getAll('components').map(String),
    state: text('state'),
    message: text('message'),
  };
}

// --- agents ----------------------------------------------------------------

app.all('/mcp', async (c) => {
  c.header('Cache-Control', 'no-store');
  const token = c.req.header('Authorization')?.match(/^Bearer (.+)$/i)?.[1];
  if (!c.env.MCP_TOKEN || !token || !(await timingSafeEqual(token, c.env.MCP_TOKEN)))
    return c.text('This address needs its token.', 401, { 'WWW-Authenticate': 'Bearer' });
  return answerMcp(c.req.raw, {
    read: async () => ({ ...toFeed(await readView(c)), checks: await readDetails(c) }),
    find: async (id) => {
      const incident = await readIncident(c.env.DB, id);
      return incident && draftOf(incident);
    },
    publish: (draft, id) => publish(c, draft, id),
  });
});

export default {
  fetch: app.fetch,
  // Each schedule is an invocation of its own, with its own processing limit.
  async scheduled({ cron, scheduledTime }, env) {
    await (cron === '*/15 * * * *' ? runStaleCheck : runChecks)(env, Math.floor(scheduledTime / 1000));
  },
} satisfies ExportedHandler<Env>;
