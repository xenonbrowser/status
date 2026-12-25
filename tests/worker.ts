// Runs the built Worker on an empty database, with Xenon and Cowtail answered by this process.
import { createHmac } from 'node:crypto';
import { afterAll, afterEach, beforeAll, beforeEach, expect, vi } from 'vitest';
import { createTestHarness } from 'wrangler';

export const ADMIN_KEY = 'test-admin-key';
export const MCP_TOKEN = 'test-mcp-token';
const COWTAIL_URL = 'https://cowtail.example/actions';
const COWTAIL_TOKEN = 'test-cowtail-token';
const AGENT_URL = 'https://agent.example/hook';
const AGENT_SECRET = 'test-agent-secret';
/** Text that no public response may contain. */
export const PRIVATE = [
  'auth.xenonbrowser.com',
  'sync.xenonbrowser.com',
  'HTTP 5',
  'cowtail',
  ADMIN_KEY,
  MCP_TOKEN,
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

export function useWorker() {
  const server = createTestHarness({
    workers: [
      {
        configPath: './wrangler.jsonc',
        secrets: { ADMIN_KEY, MCP_TOKEN, COWTAIL_URL, COWTAIL_TOKEN, AGENT_URL, AGENT_SECRET },
      },
    ],
  });
  // Minute 0 is one the job checks in. The page compares results with the real clock, so it is as recent as possible.
  const start = Math.floor(Date.now() / 120_000) * 120_000;
  const healthy = { 'sign-in': 'up', sync: 'up', storage: 'up', email: 'up' };

  const worker = {
    server,
    /** The minute the runs count from. Read this rather than the clock, which may have moved on. */
    startMinute: start / 60_000,
    /** The health results: a state for each component, the status of a failure, or a query that failed. */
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
    /** How often the health results were read. */
    reads: 0,

    /** Runs a scheduled job as if `minute` minutes had passed since the test began. */
    async run(minute: number, cron = '* * * * *') {
      const result = await server.getWorker().scheduled({ cron, scheduledTime: new Date(start + minute * 60_000) });
      expect(result).toMatchObject({ outcome: 'ok' });
    },
    up: () => (worker.health = healthy),
    down: (service: string) => (worker.health = { ...healthy, [service]: 'down' }),
    text: async (path: string) => (await server.fetch(path)).text(),

    async signIn(key = ADMIN_KEY) {
      const response = await worker.post('/admin/session', { key });
      return response.headers.get('set-cookie')?.split(';')[0] ?? '';
    },
    async post(path: string, fields: Record<string, string | string[]>, headers: Record<string, string> = {}) {
      const body = new URLSearchParams(
        Object.entries(fields).flatMap(([name, value]) => [value].flat().map((entry) => [name, entry])),
      );
      const { url } = await server.listen();
      return server.fetch(path, {
        method: 'POST',
        headers: { Origin: url.origin, 'Content-Type': 'application/x-www-form-urlencoded', ...headers },
        body: body.toString(),
        redirect: 'manual',
      });
    },
  };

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
      reads: 0,
    });
    await server.getWorker().applyD1Migrations('DB');
    // The harness sends the Worker's own requests through this process, so nothing reaches the network.
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const request = new Request(input, init);
      if (request.url === 'https://account.xenonbrowser.com/') return new Response('ok');
      if (request.url === 'https://auth.xenonbrowser.com/api/xenon/v1/accounts/methods')
        return new Response(null, { status: worker.entry });
      if (request.url === 'https://sync.xenonbrowser.com/api/query') {
        worker.reads += 1;
        expect(await request.json()).toMatchObject({ path: 'health:status', args: {} });
        if (typeof worker.health === 'number') return new Response(null, { status: worker.health });
        if (worker.health === 'error') return Response.json({ status: 'error', errorMessage: 'Server Error' });
        const until = Date.now() + (worker.checking ? 60_000 : -1);
        const value = Object.entries(worker.health).map(([component, state]) => ({ component, state, until }));
        return Response.json({ status: 'success', value });
      }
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
