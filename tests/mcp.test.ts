import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { expect, test } from 'vitest';
import { ADMIN_KEY, MCP_TOKEN, useWorker } from './worker';

const worker = useWorker();
const incident = {
  title: 'Delayed synchronization',
  impact: 'degraded',
  components: ['sync'],
  state: 'investigating',
  message: 'Changes reach other devices late.',
};
const feed = async () => JSON.parse(await worker.text('/status.json'));

async function connect() {
  const { url } = await worker.server.listen();
  const client = new Client({ name: 'test', version: '1' });
  const fetch = (address: string | URL, init?: RequestInit) =>
    worker.server.fetch(new URL(address).pathname, init as never) as unknown as Promise<Response>;
  await client.connect(
    new StreamableHTTPClientTransport(new URL('/mcp', url), {
      fetch,
      requestInit: { headers: { Authorization: `Bearer ${MCP_TOKEN}` } },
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

test.each([
  ['no token', {}],
  ['the admin key', { Authorization: `Bearer ${ADMIN_KEY}` }],
])('an agent with %s is turned away', async (_, headers) => {
  const response = await worker.server.fetch('/mcp', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: { name: 'post_incident', arguments: incident },
    }),
  });
  expect(response.status).toBe(401);
  expect((await feed()).incidents).toEqual([]);
});
