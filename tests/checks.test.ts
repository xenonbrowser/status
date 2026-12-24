import { afterAll, afterEach, beforeAll, beforeEach, expect, test, vi } from 'vitest';
import { createTestHarness } from 'wrangler';

const API_KEY = 'test-key';
const SERVICE = 'https://service.example/health';
const WEBHOOK = 'https://alerts.example/hook';

const server = createTestHarness({
  workers: [{ configPath: './wrangler.jsonc', secrets: { API_KEY } }],
});

let serviceStatus: number;
let alerts: string[];

beforeAll(() => server.listen());
afterAll(() => server.close());

beforeEach(async () => {
  serviceStatus = 200;
  alerts = [];
  await server.getWorker().applyD1Migrations('DB');
  // The harness sends the Worker's own requests through this process, so nothing reaches the network.
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    const request = new Request(input, init);
    if (request.url === SERVICE) return new Response(null, { status: serviceStatus });
    if (request.url === WEBHOOK) {
      alerts.push(((await request.json()) as { text: string }).text);
      return new Response(null, { status: 204 });
    }
    throw new Error(`Unexpected request to ${request.url}`);
  });
});

afterEach(async () => {
  vi.restoreAllMocks();
  await server.reset();
});

async function create(path: string, body: object) {
  const response = await server.fetch(path, {
    method: 'POST',
    headers: { 'X-API-Key': API_KEY, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  expect(response.ok).toBe(true);
  return (await response.json()) as { id: string };
}

async function runChecks() {
  expect(await server.getWorker().scheduled({ cron: '* * * * *' })).toMatchObject({ outcome: 'ok' });
}

test('an outage alerts once when it opens and once when it closes', async () => {
  const monitor = await create('/api/monitors', {
    name: 'Example',
    url: SERVICE,
    alert_webhook: WEBHOOK,
    retry_count: 1,
  });
  const page = await create('/api/pages', { name: 'Example', slug: 'example' });
  await create(`/api/pages/${page.id}/monitors`, { monitor_id: monitor.id });
  // The public feed, because the pages' own data is cached for a while.
  const outages = async () => {
    const feed = await (await server.fetch('/status/example/rss')).text();
    return [...feed.matchAll(/<item>\s*<title>([^(<]*)/g)].map(([, title]) => title.trim());
  };

  await runChecks();
  expect(alerts).toEqual([]);
  expect(await outages()).toEqual([]);

  serviceStatus = 503;
  await runChecks();
  await runChecks();
  expect(alerts).toEqual(['🔴 *Example* is down']);
  expect(await outages()).toEqual(['Ongoing outage: Example']);

  serviceStatus = 200;
  await runChecks();
  await runChecks();
  expect(alerts).toEqual(['🔴 *Example* is down', '✅ *Example* recovered']);
  expect(await outages()).toEqual(['Resolved: Example outage']);
});

test('the admin API refuses a missing or wrong key', async () => {
  expect((await server.fetch('/api/monitors')).status).toBe(401);
  expect((await server.fetch('/api/monitors', { headers: { 'X-API-Key': 'wrong' } })).status).toBe(401);
});
