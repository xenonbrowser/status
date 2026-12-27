// Runs the built Worker on an empty database, with Xenon and Cowtail answered by this process.
import { createHmac } from 'node:crypto';
import { afterAll, afterEach, beforeAll, beforeEach, expect, vi } from 'vitest';
import { createTestHarness } from 'wrangler';
import { change } from '../scripts/admin.ts';
import { Authenticator } from './passkey';

export const MCP_TOKEN = 'test-mcp-token';
const HEALTH_KEY = 'test-health-key';
const COWTAIL_URL = 'https://cowtail.example/actions';
const COWTAIL_TOKEN = 'test-cowtail-token';
const AGENT_URL = 'https://agent.example/hook';
const AGENT_SECRET = 'test-agent-secret';
/** An incident as the admin form and an agent send it. */
export const incident = {
  title: 'Delayed synchronization',
  impact: 'degraded',
  components: ['sync'],
  state: 'investigating',
  message: 'Changes reach other devices late.',
};
/** Text that no public response may contain. */
export const PRIVATE = [
  'auth.xenonbrowser.com',
  'sync.xenonbrowser.com',
  'HTTP 5',
  'cowtail',
  MCP_TOKEN,
  HEALTH_KEY,
  'token-',
  COWTAIL_TOKEN,
  'agent.example',
  AGENT_SECRET,
];

interface Item {
  id: string;
  dedupeKey: string;
  title: string;
  urgency: string;
  open: boolean;
}

export const cookieOf = (response: { headers: { get(name: string): string | null } }) =>
  response.headers.get('set-cookie')?.split(';')[0] ?? '';

/** Without `checks`, the page has no key for them. */
export function useWorker({ checks = true } = {}) {
  const server = createTestHarness({
    workers: [
      {
        configPath: './wrangler.jsonc',
        secrets: {
          ...(checks && { HEALTH_KEY }),
          MCP_TOKEN,
          COWTAIL_URL,
          COWTAIL_TOKEN,
          AGENT_URL,
          AGENT_SECRET,
        },
      },
    ],
  });
  const start = Math.floor(Date.now() / 60_000) * 60_000;
  const healthy = { 'sign-in': 'up', sync: 'up', storage: 'up', email: 'up' };

  let tests = 0;
  const worker = {
    server,
    /** The minute the runs count from. Read this rather than the clock, which may have moved on. */
    startMinute: start / 60_000,
    /** The health results: a state for each component, the status of a failure, or a call that failed. */
    health: healthy as Record<string, string> | number | 'error',
    /** What sign-in's own address answers. */
    entry: 200,
    /** Whether the service still checks itself. */
    checking: true,
    /** `lose` stores the item but answers with a gateway timeout, and `hang` stores it and never answers. */
    cowtail: 'up' as 'up' | 'refuse' | 'lose' | 'hang',
    items: [] as Item[],
    /** Whether the agent's webhook answers, and the calls it accepted. */
    agentUp: true,
    calls: [] as { id: string; services: string[] }[],
    recoveries: 0,
    refused: 0,
    /** What the page sent with each call for a check. */
    asked: [] as { token: string | null; before?: unknown; down?: string }[],
    /** The service refuses its own tokens, File Storage breaks a check that uses it, or one reply is lost. */
    broken: null as 'sign-in' | 'storage' | 'reply' | null,
    /** What the last check left behind for the next. */
    left: 0,
    /** Where this test's requests come from. The limit on tries counts by address and outlasts a test. */
    address: '192.0.2.1',

    /** Runs a scheduled job as if `minute` minutes had passed since the test began. */
    async run(minute: number, cron = '* * * * *') {
      const result = await server.getWorker().scheduled({ cron, scheduledTime: new Date(start + minute * 60_000) });
      expect(result).toMatchObject({ outcome: 'ok' });
    },
    up: () => (worker.health = healthy),
    down: (service: string) => (worker.health = { ...healthy, [service]: 'down' }),
    feed: async () => JSON.parse(await worker.text('/status.json')),
    text: async (path: string) => (await server.fetch(path)).text(),

    /** Runs one command of `pnpm admin` on this Worker's database. Returns the secret it prints. */
    async admin(...args: Parameters<typeof change>) {
      const { DB } = await worker.env();
      const { sql, secret } = change(...args);
      await DB.batch(sql.map((statement) => DB.prepare(statement)));
      return secret ?? '';
    },
    env: () => server.getWorker<{ DB: D1Database }>().getEnv(),
    /** Makes every code, session and token as old as if this many minutes had passed. */
    async age(minutes: number) {
      const { DB } = await worker.env();
      const by = minutes * 60;
      await DB.batch([
        DB.prepare(`UPDATE sessions SET created_at = created_at - ${by}, expires_at = expires_at - ${by}`),
        DB.prepare(`UPDATE registration_codes SET expires_at = expires_at - ${by}`),
        DB.prepare(`UPDATE mcp_tokens SET created_at = created_at - ${by}, expires_at = expires_at - ${by}`),
      ]);
    },

    /** Asks for a challenge and answers it, as the page's script does. */
    async answer(path: string, fields: Record<string, string>, respond: (challenge: string) => Record<string, string>) {
      const { challenge } = (await (await worker.post(`${path}/options`, fields)).json()) as { challenge: string };
      return worker.post(path, { ...fields, ...respond(challenge) });
    },
    /** Registers a passkey with a new code. */
    async register(passkey = new Authenticator()) {
      const code = await worker.admin('code');
      const response = await worker.answer('/admin/register', { code }, (challenge) => passkey.create(challenge));
      expect(response.status).toBe(200);
      return passkey;
    },
    /** Signs in, with a new passkey unless one is given. Returns the session's cookie. */
    async signIn(passkey?: Authenticator) {
      const used = passkey ?? (await worker.register());
      const response = await worker.answer('/admin/session', {}, (challenge) => used.get(challenge));
      expect(response.status).toBe(200);
      return cookieOf(response);
    },
    async post(path: string, fields: Record<string, string | string[]>, headers: Record<string, string> = {}) {
      const body = new URLSearchParams(
        Object.entries(fields).flatMap(([name, value]) => [value].flat().map((entry) => [name, entry])),
      );
      const { url } = await server.listen();
      return server.fetch(path, {
        method: 'POST',
        headers: {
          Origin: url.origin,
          'Content-Type': 'application/x-www-form-urlencoded',
          'CF-Connecting-IP': worker.address,
          ...headers,
        },
        body: body.toString(),
        redirect: 'manual',
      });
    },
  };

  /** As the service answers (xenonbrowser/sync, docs/deployment.md, Service health). */
  async function answerCheck(request: Request): Promise<Response> {
    const { path, args } = (await request.json()) as { path: string; args: Record<string, unknown> };
    const { key, ...rest } = args;
    expect({ path, key }).toEqual({ path: 'health:tick', key: HEALTH_KEY });
    const token = request.headers.get('Authorization');
    worker.asked.push({ token, ...rest });
    if (typeof worker.health === 'number') return new Response(null, { status: worker.health });
    if (worker.broken === 'sign-in' && token) return Response.json({ code: 'InvalidAuthHeader' }, { status: 401 });
    if (worker.health === 'error' || (worker.broken === 'storage' && args.down !== 'storage'))
      return Response.json({ status: 'error', errorMessage: 'Server Error' });
    const until = Date.now() + (worker.checking ? 60_000 : -1);
    const found = !args.before || (args.before as { content: number }).content === worker.left;
    const states = {
      ...worker.health,
      ...(args.down ? { [String(args.down)]: 'down' } : {}),
      ...(!found && { sync: 'down', storage: 'down' }),
    };
    const health = Object.entries(states).map(([component, state]) => ({ component, state, until }));
    const content = (worker.left += 1);
    if (worker.broken === 'reply') {
      worker.broken = null;
      return new Response(null, { status: 504 });
    }
    return Response.json({ status: 'success', value: { token: `token-${content}`, left: { content }, health } });
  }

  async function answerCowtail(request: Request): Promise<Response> {
    if (request.headers.get('Authorization') !== `Bearer ${COWTAIL_TOKEN}`) return new Response(null, { status: 401 });
    if (worker.cowtail === 'refuse') {
      worker.refused += 1;
      return new Response(null, { status: 503 });
    }
    const path = request.url.slice(COWTAIL_URL.length);
    const body = (await request.json()) as Item & { type: string; to: string };
    const event = path.match(/^\/api\/items\/([^/]+)\/events$/);
    if (event) {
      worker.recoveries += 1;
      const item = worker.items.find(({ id }) => id === event[1]);
      expect(body).toMatchObject({ type: 'state_changed', to: 'resolved' });
      if (!item?.open) return Response.json({ code: 'ITEM_CLOSED' }, { status: 409 });
      item.open = false;
      return Response.json({ ok: true });
    }
    expect(path).toBe('/api/items');
    expect(body).toMatchObject({ kind: 'failure' });
    let item = worker.items.find(({ dedupeKey, open }) => open && dedupeKey === body.dedupeKey);
    if (!item) {
      const { dedupeKey, title, urgency } = body;
      item = { id: `item-${worker.items.length + 1}`, dedupeKey, title, urgency, open: true };
      worker.items.push(item);
    }
    if (worker.cowtail === 'hang') return new Promise(() => {});
    if (worker.cowtail === 'lose') return new Response(null, { status: 504 });
    return Response.json({ ok: true, id: item.id });
  }

  async function answerAgent(request: Request): Promise<Response> {
    if (!worker.agentUp) return new Response(null, { status: 503 });
    const body = await request.text();
    const signature = createHmac('sha256', AGENT_SECRET).update(body).digest('hex');
    if (request.headers.get('X-Status-Signature') !== `sha256=${signature}`) return new Response(null, { status: 401 });
    worker.calls.push(JSON.parse(body));
    return Response.json({ ok: true }, { status: 202 });
  }

  beforeAll(() => server.listen());
  afterAll(() => server.close());
  beforeEach(async () => {
    Object.assign(worker, {
      health: healthy,
      entry: 200,
      checking: true,
      cowtail: 'up',
      items: [],
      agentUp: true,
      calls: [],
      recoveries: 0,
      refused: 0,
      asked: [],
      broken: null,
      left: 0,
      address: `192.0.2.${(tests += 1)}`,
    });
    await server.getWorker().applyD1Migrations('DB');
    // The harness sends the Worker's own requests through this process, so nothing reaches the network.
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const request = new Request(input, init);
      if (request.url === 'https://account.xenonbrowser.com/') return new Response('ok');
      if (request.url === 'https://auth.xenonbrowser.com/api/xenon/v1/accounts/methods')
        return new Response(null, { status: worker.entry });
      if (request.url === 'https://auth.xenonbrowser.com/health') return Response.json(worker.health);
      if (request.url === 'https://sync.xenonbrowser.com/api/mutation') return answerCheck(request);
      if (request.url.startsWith(COWTAIL_URL)) return answerCowtail(request);
      if (request.url === AGENT_URL) return answerAgent(request);
      throw new Error(`Unexpected request to ${request.url}`);
    });
  });
  afterEach(async () => {
    vi.restoreAllMocks();
    await server.reset();
  });

  return worker;
}
