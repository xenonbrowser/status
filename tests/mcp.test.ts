import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { expect, test } from 'vitest';
import { incident, MCP_TOKEN, useWorker } from './worker';

const worker = useWorker();
const { feed } = worker;

async function connect(token = MCP_TOKEN) {
  const { url } = await worker.server.listen();
  const client = new Client({ name: 'test', version: '1' });
  const fetch = (address: string | URL, init?: RequestInit) =>
    worker.server.fetch(new URL(address).pathname, init as never) as unknown as Promise<Response>;
  await client.connect(
    new StreamableHTTPClientTransport(new URL('/mcp', url), {
      fetch,
      requestInit: { headers: { Authorization: `Bearer ${token}` } },
    }),
  );
  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const { content, isError } = await client.callTool({ name, arguments: args });
    return { text: (content as { text: string }[])[0].text, isError };
  };
  return { client, call };
}

test('an agent reads the status, then posts, updates and resolves an incident on the public page', async () => {
  worker.down('sync');
  await worker.run(0);
  const { client, call } = await connect();
  const { tools } = await client.listTools();
  // Deleting is left to the owner's admin page.
  expect(tools.map(({ name }) => name)).toEqual(['get_status', 'post_incident', 'update_incident']);
  const status = JSON.parse((await call('get_status')).text);
  expect(status.components).toContainEqual(expect.objectContaining({ id: 'sync', status: 'outage' }));
  // Fills the shared cache, which must not hide the change.
  expect((await feed()).incidents).toEqual([]);

  expect((await call('post_incident', incident)).isError).toBe(false);
  const [posted] = (await feed()).incidents;
  expect(posted).toMatchObject({ title: incident.title, components: ['sync'] });
  // The same post again, as after a lost answer.
  expect((await call('post_incident', incident)).text).toContain(posted.id);
  expect((await feed()).incidents).toHaveLength(1);

  await call('update_incident', { id: posted.id, state: 'resolved', message: 'Changes arrive on time.' });
  const [resolved] = (await feed()).incidents;
  expect(resolved).toMatchObject({ title: incident.title, impact: 'degraded', components: ['sync'] });
  expect(resolved.updates.map(({ state }: { state: string }) => state)).toEqual(['resolved', 'investigating']);
});

test.each([
  ['text that must not be public', { message: 'Write to someone@example.com' }, 'an email address'],
  ['a service that is not listed', { components: ['billing'] }, 'Choose a listed service.'],
  ['a field of another type', { title: 7 }, 'Title needs 1 to 120 characters.'],
])('an agent cannot publish %s', async (_, change, reason) => {
  const { call } = await connect();
  const answer = await call('post_incident', { ...incident, ...change });
  expect(answer).toEqual({ isError: true, text: expect.stringContaining(reason) });
  expect((await feed()).incidents).toEqual([]);
});

test('before the first passkey, an outage is still reported and its agent posts and resolves the incident', async () => {
  worker.down('sync');
  for (const minute of [0, 1, 2, 3]) await worker.run(minute);
  expect(worker.items).toMatchObject([{ open: true }]);
  expect(worker.calls).toHaveLength(1);
  const { call } = await connect();
  await call('post_incident', { ...incident, impact: 'outage' });

  worker.up();
  await worker.run(4);
  expect(worker.items).toMatchObject([{ open: false }]);
  const [{ id }] = (await feed()).incidents;
  await call('update_incident', { id, state: 'resolved', message: 'Changes arrive on time.' });
  expect(await worker.text('/')).toContain('Services have recovered');
  expect((await worker.server.fetch('/admin')).status).toBe(401);
});

/** Posts an incident with one bare request, and returns the status of the answer. */
async function postWith(token?: string) {
  const response = await worker.server.fetch('/mcp', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(token && { Authorization: `Bearer ${token}` }) },
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: { name: 'post_incident', arguments: incident },
    }),
  });
  return response.status;
}

test('an agent without a token, or with a made-up one, is turned away', async () => {
  expect(await postWith()).toBe(401);
  expect(await postWith(`xst_${'a'.repeat(43)}`)).toBe(401);
  expect((await feed()).incidents).toEqual([]);
});

test.each([
  ['has expired', () => worker.age(24 * 60)],
  ['was revoked', () => worker.admin('revoke-token', 'laptop')],
])('a token that %s is turned away, and no other', async (_, end) => {
  const token = await worker.admin('token', 'laptop', 'incidents:post', '1');
  const other = await worker.admin('token', 'phone', 'incidents:post', '2');
  expect(await postWith(token)).toBe(200);
  await end();
  expect(await postWith(token)).toBe(401);
  expect(await postWith(other)).toBe(200);
});

test.each([
  ['status:read', ['get_status']],
  ['incidents:post', ['post_incident']],
  ['incidents:update', ['update_incident']],
  ['announcements:draft', []],
  ['announcements:preview', []],
  ['announcements:submit', []],
  ['announcements:health', []],
])('a token for %s sees and calls only its own tools', async (scope, allowed: string[]) => {
  const shared = await connect();
  await shared.call('post_incident', incident);
  const [{ id }] = (await feed()).incidents;
  const { client, call } = await connect(await worker.admin('token', 'limited', scope));
  expect((await client.listTools()).tools.map(({ name }) => name)).toEqual(allowed);

  const calls: Record<string, Record<string, unknown>> = {
    get_status: {},
    post_incident: { ...incident, title: 'Slow sign-in' },
    update_incident: { id, state: 'resolved', message: 'Changes arrive on time.' },
  };
  for (const [name, args] of Object.entries(calls)) {
    if (allowed.includes(name)) expect((await call(name, args)).isError, name).toBe(false);
    else await expect(call(name, args), name).rejects.toThrow('This token does not allow');
  }
  const { incidents } = await feed();
  expect(incidents).toHaveLength(allowed.includes('post_incident') ? 2 : 1);
  const original = incidents.find((entry: { id: string }) => entry.id === id);
  expect(original.updates).toHaveLength(allowed.includes('update_incident') ? 2 : 1);
});

test.each([
  ['a name that would end the statement', ["x'); --", 'status:read'], 'Name the token'],
  ['no scope', ['laptop', ''], 'Give --scopes'],
  ['a scope that does not exist', ['laptop', 'status:read,admin'], 'No scope is named admin'],
  ['no end within 90 days', ['laptop', 'status:read', '91'], '--days goes from 1 to 90'],
])('no token is created with %s', async (_, [name, scopes, days], reason) => {
  await expect(worker.admin('token', name, scopes, days)).rejects.toThrow(reason);
});
