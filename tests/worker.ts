// Runs the built Worker on an empty database, with Xenon and Cowtail answered by this process.
import { afterAll, afterEach, beforeAll, beforeEach, expect, vi } from 'vitest';
import { createTestHarness } from 'wrangler';

export const ADMIN_KEY = 'test-admin-key';
export const MCP_TOKEN = 'test-mcp-token';
const COWTAIL_URL = 'https://cowtail.example/actions';
const COWTAIL_TOKEN = 'test-cowtail-token';
/** Text that no public response may contain. */
export const PRIVATE = ['auth.xenonbrowser.com', 'HTTP 5', 'cowtail', ADMIN_KEY, MCP_TOKEN, COWTAIL_TOKEN];

interface Item {
  id: string;
  dedupeKey: string;
  title: string;
  urgency: string;
  open: boolean;
}

export function useWorker() {
  const server = createTestHarness({
    workers: [{ configPath: './wrangler.jsonc', secrets: { ADMIN_KEY, MCP_TOKEN, COWTAIL_URL, COWTAIL_TOKEN } }],
  });
  const start = Math.floor(Date.now() / 60_000) * 60_000;
  const healthy = { 'sign-in': 'up', sync: 'up', storage: 'up', email: 'up' };

  const worker = {
    server,
    /** The minute the runs count from. Read this rather than the clock, which may have moved on. */
    startMinute: start / 60_000,
    /** What the health address answers: its JSON, or the status of a failure. */
    health: healthy as Record<string, string> | number,
    /** `lose` stores the item but answers with a gateway timeout, and `hang` stores it and never answers. */
    cowtail: 'up' as 'up' | 'refuse' | 'lose' | 'hang',
    items: [] as Item[],
    recoveries: 0,
    refused: 0,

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

  beforeAll(() => server.listen());
  afterAll(() => server.close());
  beforeEach(async () => {
    Object.assign(worker, { health: healthy, cowtail: 'up', items: [], recoveries: 0, refused: 0 });
    await server.getWorker().applyD1Migrations('DB');
    // The harness sends the Worker's own requests through this process, so nothing reaches the network.
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const request = new Request(input, init);
      if (request.url === 'https://account.xenonbrowser.com/') return new Response('ok');
      if (request.url === 'https://auth.xenonbrowser.com/health')
        return typeof worker.health === 'number'
          ? new Response(null, { status: worker.health })
          : Response.json(worker.health);
      if (request.url.startsWith(COWTAIL_URL)) return answerCowtail(request);
      throw new Error(`Unexpected request to ${request.url}`);
    });
  });
  afterEach(async () => {
    vi.restoreAllMocks();
    await server.reset();
  });

  return worker;
}
