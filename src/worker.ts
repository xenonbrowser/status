import { Hono, type Context } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { getCookie, setCookie } from 'hono/cookie';
import { csrf } from 'hono/csrf';
import {
  isValidCode,
  readSignedInAt,
  register,
  registrationOptions,
  scopesOf,
  SESSION_LASTS,
  signIn,
  signInOptions,
  signOut,
} from './access';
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
  registerPage,
  rss,
  signInPage,
  type ServiceDetail,
} from './html';
import { deleteIncident, postIncident, refuse, type Draft } from './incidents';
import { answerMcp } from './mcp';
import { readIncident, readRows, toFeed, toView } from './model';

type App = { Bindings: Env; Variables: { signedInAt: number } };
type C = Context<App>;
const app = new Hono<App>();

const seconds = () => Math.floor(Date.now() / 1000);
const readView = async (c: C) => {
  const now = seconds();
  return toView(await readRows(c.env.DB, now), now);
};

app.use(async (c, next) => {
  await next();
  const headers = {
    'Content-Security-Policy': `default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; font-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'none'; form-action ${c.req.path.startsWith('/admin') ? "'self'" : "'none'"}; frame-ancestors 'none'`,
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

const COOKIE = 'status-session';
/** Deleting an incident needs a passkey used this recently, in seconds. */
const RECENT = 300;
const cookieOptions = { path: '/admin', httpOnly: true, secure: true, sameSite: 'Strict' } as const;

app.use('/admin/*', csrf(), bodyLimit({ maxSize: 64 * 1024 }), async (c, next) => {
  c.header('Cache-Control', 'no-store');
  c.header('X-Robots-Tag', 'noindex');
  return next();
});

// Everything up to the next `app.use` answers without a session.
const limited = async (c: C, next: () => Promise<void>) => {
  const { success } = await c.env.ADMIN_LIMIT.limit({ key: c.req.header('CF-Connecting-IP') ?? '' });
  return success ? next() : c.json({ error: 'Too many tries. Wait a minute.' }, 429);
};
const readAnswer = async (c: C) => {
  const form = await readForm(c);
  const field = (name: string) => form.get(name)?.[0] ?? '';
  return {
    code: field('code'),
    answer: {
      id: field('id'),
      clientData: field('clientData'),
      authenticatorData: field('authenticatorData'),
      signature: field('signature'),
    },
  };
};

// Without the link that `pnpm admin code` prints, this page does not exist.
app.get('/admin/register', async (c) => {
  const code = c.req.query('code') ?? '';
  return (await isValidCode(c.env, code, seconds())) ? c.html(registerPage(code)) : c.notFound();
});
app.post('/admin/register/options', limited, async (c) => {
  const options = await registrationOptions(c.env, (await readAnswer(c)).code, seconds());
  return options ? c.json(options) : c.json({ error: 'This link is used or expired.' }, 403);
});
app.post('/admin/register', limited, async (c) => {
  const { code, answer } = await readAnswer(c);
  if (!(await register(c.env, code, answer, seconds())))
    return c.json({ error: 'This passkey was not registered. Try again, or with a new link.' }, 403);
  return c.json({ next: '/admin' });
});
app.post('/admin/session/options', limited, async (c) => c.json(await signInOptions(c.env, seconds())));
app.post('/admin/session', limited, async (c) => {
  const session = await signIn(c.env, (await readAnswer(c)).answer, getCookie(c, COOKIE), seconds());
  if (!session) return c.json({ error: 'This passkey was not accepted. Try again.' }, 403);
  setCookie(c, COOKIE, session, { ...cookieOptions, maxAge: SESSION_LASTS });
  return c.json({});
});
app.post('/admin/session/end', async (c) => {
  await signOut(c.env, getCookie(c, COOKIE) ?? '');
  setCookie(c, COOKIE, '', { ...cookieOptions, maxAge: 0 });
  return c.redirect('/admin', 303);
});

/** Asks for the passkey, then carries on: with the same page, or by sending the same form again. */
const askToSignIn = async (c: C) =>
  c.html(signInPage(c.req.method === 'POST' ? { path: c.req.path, form: await readForm(c) } : undefined), 401);

app.use('/admin/*', async (c, next) => {
  const signedInAt = await readSignedInAt(c.env, getCookie(c, COOKIE), seconds());
  if (signedInAt === null) return askToSignIn(c);
  c.set('signedInAt', signedInAt);
  return next();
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
  if (seconds() - c.get('signedInAt') > RECENT) return askToSignIn(c);
  await deleteIncident(c.env.DB, c.req.param('id'));
  await forget(c, c.req.param('id'));
  return c.redirect('/admin', 303);
});

/** The text fields of a form. Anything else that is sent counts as an empty form. */
async function readForm(c: C): Promise<Map<string, string[]>> {
  const sent = await c.req.parseBody({ all: true }).catch(() => ({}));
  return new Map(
    Object.entries(sent).map(([name, value]) => [
      name,
      [value].flat().filter((entry): entry is string => typeof entry === 'string'),
    ]),
  );
}

async function readDraft(c: C): Promise<Draft> {
  const form = await readForm(c);
  const text = (name: string) => (form.get(name)?.[0] ?? '').trim();
  return {
    title: text('title'),
    impact: text('impact'),
    components: form.get('components') ?? [],
    state: text('state'),
    message: text('message'),
  };
}

// --- agents ----------------------------------------------------------------

app.all('/mcp', async (c) => {
  c.header('Cache-Control', 'no-store');
  const token = c.req.header('Authorization')?.match(/^Bearer (.+)$/i)?.[1];
  const scopes = token ? await scopesOf(c.env, token, seconds()) : null;
  if (!scopes) return c.text('This address needs its token.', 401, { 'WWW-Authenticate': 'Bearer' });
  return answerMcp(c.req.raw, scopes, {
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
