import { expect, test } from 'vitest';
import { SERVICES } from '../src/services';
import { ADMIN_KEY, PRIVATE, useWorker } from './worker';

const DAY = 24 * 60;
const worker = useWorker();

const incident = {
  title: 'Delayed synchronization',
  impact: 'degraded',
  components: ['sync'],
  state: 'investigating',
  message: 'Changes reach other devices late.',
};
const feed = async () => JSON.parse(await worker.text('/status.json'));
const uptimeOf = (html: string, service: string) =>
  html.match(new RegExp(`>${service}</h3>[\\s\\S]*?aria-label="([^"]+)"`))?.[1];

test('an incident posted, updated and resolved in the admin page changes the public pages', async () => {
  await worker.run(0);
  // Fills the shared cache, which must not hide the change.
  expect(await worker.text('/')).toContain('All systems operational');
  const headers = { Cookie: await worker.signIn() };

  expect((await worker.post('/admin/incidents', incident, headers)).status).toBe(303);
  const posted = await worker.text('/');
  expect(posted).toContain('Some services are degraded');
  expect(posted).toContain(incident.message);
  const { id } = (await feed()).incidents[0];

  const path = `/admin/incidents/${id}`;
  await worker.post(path, { ...incident, state: 'identified', message: 'We found the cause.' }, headers);
  const updated = await worker.text(`/incidents/${id}`);
  expect(updated.indexOf('We found the cause.')).toBeLessThan(updated.indexOf(incident.message));
  expect(updated).toContain(incident.message);

  await worker.post(path, { ...incident, state: 'resolved', message: 'Changes arrive on time.' }, headers);
  expect(await worker.text('/')).toContain('Services have recovered');
  expect(await worker.text('/history')).toContain('Resolved');

  await worker.post(`${path}/delete`, {}, headers);
  expect((await feed()).incidents).toEqual([]);
});

test.each([
  ['an email address', 'Write to someone@example.com'],
  ['an identifier', 'Account 0b9f4c1e-6a53-4f0e-9d0b-2f6f0a3f7a11'],
  ['a network address', 'Host 192.0.2.10 failed'],
  ['a link', 'See https://example.com'],
  ['a key or token', 'Token abcdefghijklmnopqrstuvwxyz'],
])('incident text with %s is refused and never published', async (what, message) => {
  const headers = { Cookie: await worker.signIn() };
  const response = await worker.post('/admin/incidents', { ...incident, message }, headers);
  expect(response.status).toBe(422);
  expect(await response.text()).toContain(`Message must not contain ${what}.`);
  expect((await feed()).incidents).toEqual([]);
});

test('uptime matches the stored results across days with failures, maintenance and no data', async () => {
  // The first failed day falls two days back, whatever time of day the test runs.
  await worker.run(-2 * DAY);
  await worker.run(-2 * DAY);
  await worker.run(-2 * DAY);
  worker.down('sync');
  await worker.run(-2 * DAY);
  await worker.post('/admin/incidents', { ...incident, impact: 'maintenance' }, { Cookie: await worker.signIn() });
  await worker.run(0);

  const html = await worker.text('/');
  expect(uptimeOf(html, 'Synchronization')).toBe(
    'Past 90 days: 75.00% uptime. Days: 1 with failed checks, 1 with maintenance, 88 without results',
  );
  expect(uptimeOf(html, 'Storage')).toBe('Past 90 days: 100% uptime. Days: 88 without results');
  expect(html).toContain('Maintenance in progress');
});

test('services are read every 2 minutes, and every minute of an outage, which counts for no more time than it took', async () => {
  for (let minute = 0; minute < 10; minute += 1) await worker.run(minute);
  expect(worker.reads).toBe(5);
  worker.down('sync');
  for (let minute = 10; minute < 13; minute += 1) await worker.run(minute);
  // The first failure is read twice.
  expect(worker.reads).toBe(9);
  worker.up();
  for (let minute = 13; minute < 17; minute += 1) await worker.run(minute);
  expect(worker.reads).toBe(12);
  // 15 of 19 minutes: 2 for each read while all is well, 1 for each during the outage.
  expect(uptimeOf(await worker.text('/'), 'Synchronization')).toContain('78.94% uptime');
});

test('public responses never contain an address, a raw error, an alert setting or a key', async () => {
  worker.health = 503;
  await worker.run(0);
  await worker.post('/admin/incidents', { ...incident, impact: 'outage' }, { Cookie: await worker.signIn() });
  const { incidents } = await feed();
  for (const path of ['/', '/history', '/status.json', '/rss', `/incidents/${incidents[0].id}`, '/nothing-here']) {
    const text = await worker.text(path);
    expect(text).toMatch(/Synchronization|sync|not found/);
    for (const secret of PRIVATE) expect(text).not.toContain(secret);
  }
});

test('the pages load only files this Worker serves', async () => {
  const response = await worker.server.fetch('/');
  expect(response.headers.get('Content-Security-Policy')).toContain("default-src 'none'");
  const html = await response.text();
  const files = [...html.matchAll(/<(?:script|img|link rel="(?:stylesheet|icon)")[^>]*?(?:src|href)="([^"]+)"/g)];
  expect(files.length).toBeGreaterThan(3);
  for (const [, file] of files) {
    expect(file).toMatch(/^\/[^/]/);
    expect((await worker.server.fetch(file)).status, file).toBe(200);
  }
});

test('the admin pages need the key, and refuse a form sent from another site', async () => {
  expect((await worker.server.fetch('/admin')).status).toBe(401);
  expect(await worker.signIn('wrong')).toBe('');
  expect((await worker.post('/admin/incidents', incident)).status).toBe(401);

  const Cookie = await worker.signIn(ADMIN_KEY);
  expect((await worker.server.fetch('/admin', { headers: { Cookie } })).status).toBe(200);
  const foreign = await worker.post('/admin/incidents', incident, { Cookie, Origin: 'https://example.com' });
  expect(foreign.status).toBe(403);
  expect((await feed()).incidents).toEqual([]);
});

test('running the checks again adds no service and keeps the first start time', async () => {
  const { DB } = await worker.server.getWorker<{ DB: D1Database }>().getEnv();
  const services = async () => (await DB.prepare('SELECT id, tracked_since FROM services ORDER BY id').all()).results;
  await worker.run(0);
  const first = await services();
  expect(first).toHaveLength(SERVICES.length);
  await worker.run(4);
  expect(await services()).toEqual(first);
});

test('daily totals are deleted after 90 days', async () => {
  const { DB } = await worker.server.getWorker<{ DB: D1Database }>().getEnv();
  await worker.run(-92 * DAY);
  const midnight = -(worker.startMinute % DAY);
  await worker.run(midnight);
  const { results } = await DB.prepare('SELECT DISTINCT day FROM uptime_days').all();
  expect(results).toHaveLength(1);
});
