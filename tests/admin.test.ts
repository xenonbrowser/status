import { expect, test } from 'vitest';
import { signInOptions } from '../src/access';
import { SERVICES } from '../src/services';
import { Authenticator, type Fault } from './passkey';
import { cookieOf, incident, useWorker } from './worker';

const worker = useWorker();
const { feed } = worker;
const open = async (Cookie: string, path = '/admin') => worker.server.fetch(path, { headers: { Cookie } });
const passkeys = async () => {
  const { DB } = await worker.env();
  return DB.prepare('SELECT COUNT(*) AS count FROM passkeys').first<number>('count');
};
const registerPage = (code: string) => worker.server.fetch(`/admin/register?code=${code}`);
const askWith = (code: string) => worker.post('/admin/register/options', { code });

test('without a session, the admin page offers only sign-in, even before the first passkey', async () => {
  worker.down('sync');
  await worker.run(0);
  for (const path of ['/admin', '/admin/incidents/new', '/admin/incidents/any']) {
    const response = await worker.server.fetch(path);
    expect(response.status).toBe(401);
    const html = await response.text();
    expect(html).toContain('Sign in with a passkey');
    expect(html).not.toMatch(/regist/i);
    for (const { title } of SERVICES) expect(html).not.toContain(title);
    expect(html).not.toContain('Incident');
  }
});

// --- codes -----------------------------------------------------------------

test('a code opens the registration page and registers one passkey, signs nobody in, and does not work again', async () => {
  expect((await registerPage('')).status).toBe(404);
  const code = await worker.admin('code');
  expect((await registerPage('')).status).toBe(404);
  const page = await registerPage(code);
  expect(page.status).toBe(200);
  expect(await page.text()).toContain(`name="code" value="${code}"`);
  const passkey = new Authenticator();
  const response = await worker.answer('/admin/register', { code }, (challenge) => passkey.create(challenge));
  expect(response.status).toBe(200);
  expect(cookieOf(response)).toBe('');
  expect((await open('')).status).toBe(401);

  expect((await registerPage(code)).status).toBe(404);
  expect((await askWith(code)).status).toBe(403);
  expect((await open(await worker.signIn(passkey))).status).toBe(200);
});

test.each([
  ['expired', () => worker.age(15)],
  ['was replaced by a newer one', () => worker.admin('code')],
])('a code that %s registers nothing', async (_, end) => {
  const code = await worker.admin('code');
  const { challenge } = (await (await askWith(code)).json()) as { challenge: string };
  await end();
  expect((await registerPage(code)).status).toBe(404);
  expect((await askWith(code)).status).toBe(403);
  // The browser may have asked in time and answer too late.
  const late = await worker.post('/admin/register', { code, ...new Authenticator().create(challenge) });
  expect(late.status).toBe(403);
  expect(await passkeys()).toBe(0);
});

test('two passkeys created with one code at the same time leave one', async () => {
  const code = await worker.admin('code');
  const responses = await Promise.all(
    [1, 2].map(() => worker.answer('/admin/register', { code }, (challenge) => new Authenticator().create(challenge))),
  );
  expect(responses.map(({ status }) => status).sort()).toEqual([200, 403]);
  expect(await passkeys()).toBe(1);
});

test('when every passkey is lost, a new code registers the next one', async () => {
  const lost = await worker.signIn();
  expect((await open(lost)).status).toBe(200);
  await worker.admin('revoke-passkey', 'all');
  expect((await open(lost)).status).toBe(401);
  expect((await open(await worker.signIn())).status).toBe(200);
});

// --- passkeys --------------------------------------------------------------

const faults: [string, Fault][] = [
  ['on another site', { origin: 'https://status.example.com' }],
  ['for another site', { site: 'xenonbrowser.com' }],
  ['without checking the person', { unverified: true }],
  ['inside a page of another site', { crossOrigin: true }],
  ['for something else', { type: 'payment.get' }],
];

test.each(faults)('a passkey created %s is not registered', async (_, fault) => {
  const code = await worker.admin('code');
  const passkey = new Authenticator();
  const tryWith = (made: Fault) =>
    worker.answer('/admin/register', { code }, (challenge) => passkey.create(challenge, made));
  expect((await tryWith(fault)).status).toBe(403);
  expect(await passkeys()).toBe(0);
  expect((await tryWith({})).status).toBe(200);
});

test.each(faults)('a passkey used %s signs nobody in', async (_, fault) => {
  const passkey = await worker.register();
  const response = await worker.answer('/admin/session', {}, (challenge) => passkey.get(challenge, fault));
  expect(response.status).toBe(403);
  expect(cookieOf(response)).toBe('');
  await worker.signIn(passkey);
});

test('a signature from another key signs nobody in', async () => {
  const passkey = await worker.register();
  const { id } = passkey.get('');
  const response = await worker.answer('/admin/session', {}, (challenge) => ({
    ...new Authenticator().get(challenge),
    id,
  }));
  expect(response.status).toBe(403);
});

test('a copy of a passkey that counts its uses is refused', async () => {
  const passkey = await worker.register();
  passkey.counter = 5;
  await worker.signIn(passkey);
  const copy = await worker.answer('/admin/session', {}, (challenge) => passkey.get(challenge));
  expect(copy.status).toBe(403);
  passkey.counter = 6;
  await worker.signIn(passkey);
});

test('one answer signs in once', async () => {
  const passkey = await worker.register();
  let answer: Record<string, string> = {};
  const first = await worker.answer('/admin/session', {}, (challenge) => (answer = passkey.get(challenge)));
  expect(first.status).toBe(200);
  // Signing out must not make the answer good again.
  await worker.post('/admin/session/end', {}, { Cookie: cookieOf(first) });
  expect((await worker.post('/admin/session', answer)).status).toBe(403);
});

test('a challenge works for five minutes, for its own purpose, and only when the Worker made it', async () => {
  const passkey = await worker.register();
  const now = worker.startMinute * 60;
  const { DB } = await worker.env();
  const madeAt = async (at: number) => (await signInOptions({ DB } as never, at)).challenge;
  const { challenge: toRegister } = (await (await askWith(await worker.admin('code'))).json()) as { challenge: string };
  const fresh = await madeAt(now);
  const refused = [await madeAt(now - 300), toRegister, fresh.replace(/^\d+/, String(now + 9000)), 'made-up'];
  for (const challenge of refused)
    expect((await worker.post('/admin/session', passkey.get(challenge))).status, challenge).toBe(403);
  expect((await worker.post('/admin/session', passkey.get(fresh))).status).toBe(200);
});

// --- sessions --------------------------------------------------------------

test.each([
  ['expired', () => worker.age(2)],
  ['was signed out', (Cookie: string) => worker.post('/admin/session/end', {}, { Cookie })],
  ['was ended with the others', () => worker.admin('end-sessions')],
])('a session that %s opens nothing', async (_, end) => {
  const passkey = await worker.register();
  const Cookie = await worker.signIn(passkey);
  // It lasts an hour, and the clock has moved on a little since.
  await worker.age(58);
  expect((await open(Cookie)).status).toBe(200);
  await end(Cookie);
  for (const cookie of [Cookie, '', 'status-session=made-up']) {
    const page = await open(cookie);
    expect(page.status).toBe(401);
    expect(await page.text()).not.toContain(SERVICES[0].title);
    expect((await worker.post('/admin/incidents', incident, { Cookie: cookie })).status).toBe(401);
  }
  expect((await feed()).incidents).toEqual([]);
  expect((await open(await worker.signIn(passkey))).status).toBe(200);
});

test('only the admin page gets the session, and no script does', async () => {
  const passkey = await worker.register();
  const response = await worker.answer('/admin/session', {}, (challenge) => passkey.get(challenge));
  expect(response.headers.get('set-cookie')).toMatch(/Max-Age=3600; Path=\/admin; HttpOnly; Secure; SameSite=Strict/);
});

test('an incident written in a session that ended is not lost', async () => {
  const passkey = await worker.register();
  const Cookie = await worker.signIn(passkey);
  await worker.age(60);
  const message = 'Changes "arrive" <late>.';
  const response = await worker.post('/admin/incidents', { ...incident, message }, { Cookie });
  expect(response.status).toBe(401);
  const [, action, inputs] = (await response.text()).match(/action="([^"]+)" id="resume-form" hidden>(.*?)<\/form>/)!;
  expect(action).toBe('/admin/incidents');
  expect(inputs).toContain('name="components" value="sync"');
  expect(inputs).toContain('name="message" value="Changes &quot;arrive&quot; &lt;late&gt;."');
});

test('deleting an incident needs a passkey used in the last five minutes', async () => {
  const passkey = await worker.register();
  const before = await worker.signIn(passkey);
  await worker.post('/admin/incidents', incident, { Cookie: before });
  const path = `/admin/incidents/${(await feed()).incidents[0].id}/delete`;
  await worker.age(6);
  const asked = await worker.post(path, {}, { Cookie: before });
  expect(asked.status).toBe(401);
  expect(await asked.text()).toContain(`action="${path}" id="resume-form"`);
  expect((await feed()).incidents).toHaveLength(1);

  const again = await worker.answer('/admin/session', {}, (challenge) => passkey.get(challenge));
  expect((await worker.post(path, {}, { Cookie: cookieOf(again) })).status).toBe(303);
  expect((await feed()).incidents).toEqual([]);
});

test('using the passkey again ends the session before it', async () => {
  const passkey = await worker.register();
  const before = await worker.signIn(passkey);
  const { challenge } = (await (await worker.post('/admin/session/options', {})).json()) as { challenge: string };
  expect((await open(before)).status).toBe(200);
  const after = await worker.post('/admin/session', passkey.get(challenge), { Cookie: before });
  expect((await open(before)).status).toBe(401);
  expect((await open(cookieOf(after))).status).toBe(200);
});

// --- requests --------------------------------------------------------------

test('a form sent from another site does nothing', async () => {
  const Cookie = await worker.signIn();
  await worker.post('/admin/incidents', incident, { Cookie });
  const path = `/admin/incidents/${(await feed()).incidents[0].id}`;
  const code = await worker.admin('code');
  for (const [address, fields] of [
    ['/admin/incidents', incident],
    [path, incident],
    [`${path}/delete`, {}],
    ['/admin/session/end', {}],
    ['/admin/session/options', {}],
    ['/admin/session', {}],
    ['/admin/register/options', { code }],
    ['/admin/register', { code }],
  ] as const) {
    const response = await worker.post(address, { ...fields }, { Cookie, Origin: 'https://example.com' });
    expect(response.status, address).toBe(403);
    expect(await response.text(), address).toBe('Forbidden');
  }
  expect((await feed()).incidents).toMatchObject([{ updates: [{ state: 'investigating' }] }]);
  expect((await open(Cookie)).status).toBe(200);
});

test('one address can try only so often, and stops nobody else', async () => {
  const code = await worker.admin('code');
  // The limit counts by the minute, and a run can fall across two.
  const tries = await Promise.all(Array.from({ length: 41 }, () => askWith('0000')));
  expect(tries.map(({ status }) => status)).toContain(429);
  const elsewhere = { 'CF-Connecting-IP': '198.51.100.1' };
  expect((await worker.post('/admin/register/options', { code }, elsewhere)).status).toBe(200);
});

test('the database holds no code, session or token that works', async () => {
  const session = (await worker.signIn()).split('=')[1];
  const code = await worker.admin('code');
  const token = await worker.admin('token', 'laptop', 'status:read');
  const { DB } = await worker.env();
  const tables = await DB.batch(
    ['registration_codes', 'sessions', 'mcp_tokens'].map((table) => DB.prepare(`SELECT * FROM ${table}`)),
  );
  expect(tables.map(({ results }) => results.length)).toEqual([1, 1, 1]);
  const stored = JSON.stringify(tables.map(({ results }) => results));
  for (const secret of [session, code, code.replaceAll('-', ''), token]) expect(stored).not.toContain(secret);
});
