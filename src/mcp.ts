// The Model Context Protocol, as much of it as three tools need. The official server package takes several times the
// free plan's processing limit on a cold start, so only the tests use it: its client drives this file.
import type { Draft } from './incidents';
import { IMPACTS, STATES } from './model';
import type { Scope } from './scopes';
import { SERVICES } from './services';

const VERSIONS = ['2025-11-25', '2025-06-18', '2025-03-26'];

const INSTRUCTIONS = `Reads and writes Xenon's public status page.
Everything you post is public at once, to everyone who uses Xenon, and only the owner can delete it. Post only when the owner asked for it, or when get_status shows a service failing and no open incident covers it.
Call get_status first. One problem is one incident: add to the open one with update_incident, and end it with state "resolved" once the checks pass again.
Write for the people who use the service. Say what they notice and what still works. Never include addresses, links, account details, error text or a guess at the cause.`;

/** What the tools need from the Worker. */
export interface StatusPage {
  read(): Promise<{ incidents: { id: string; title: string; updates: { state: string }[] }[] }>;
  /** An incident as a draft without a message. */
  find(id: string): Promise<Draft | undefined>;
  publish(draft: Draft, id?: string): Promise<{ id: string } | { refusal: string }>;
}

const fields = {
  title: { type: 'string', description: 'What is wrong, in a few words. At most 120 characters.' },
  impact: { type: 'string', enum: Object.keys(IMPACTS) },
  components: {
    type: 'array',
    items: { type: 'string', enum: SERVICES.map(({ id }) => id) },
    minItems: 1,
    description: 'The services it affects.',
  },
  state: { type: 'string', enum: Object.keys(STATES) },
  message: { type: 'string', description: 'What people notice now. Plain text, at most 500 characters.' },
};
const input = (properties: object, required: string[]) => ({
  type: 'object',
  properties,
  required,
  additionalProperties: false,
});

/** The one scope each tool needs. A tool that is not listed here can be neither seen nor called. */
const SCOPE_OF: Record<string, Scope> = {
  get_status: 'status:read',
  post_incident: 'incidents:post',
  update_incident: 'incidents:update',
};

const TOOLS = [
  {
    name: 'get_status',
    description:
      'The status of every service, the incidents that are open or ended in the past 14 days, and the private detail of each last check. A check detail is for you to work with and must never be posted.',
    inputSchema: input({}, []),
    annotations: { readOnlyHint: true },
  },
  {
    name: 'post_incident',
    description: 'Publishes a new incident or planned maintenance on the public page.',
    inputSchema: input(fields, Object.keys(fields)),
  },
  {
    name: 'update_incident',
    description: 'Adds a public update to an incident. State "resolved" ends it. Fields left out keep their value.',
    inputSchema: input({ id: { type: 'string', description: 'The incident ID from get_status.' }, ...fields }, [
      'id',
      'state',
      'message',
    ]),
  },
];

const text = (value: string, isError = false) => ({ content: [{ type: 'text', text: value }], isError });

/** A draft from what a caller sent. `refuse` answers for a field that is missing or of another type. */
function toDraft(sent: Record<string, unknown>, current?: Draft): Draft {
  const field = (name: 'title' | 'impact' | 'state' | 'message') => {
    const value = sent[name] ?? current?.[name];
    return typeof value === 'string' ? value.trim() : '';
  };
  const components = sent.components ?? current?.components;
  return {
    title: field('title'),
    impact: field('impact'),
    components: Array.isArray(components) ? [...new Set(components.map(String))] : [],
    state: field('state'),
    message: field('message'),
  };
}

async function callTool(name: unknown, sent: Record<string, unknown>, page: StatusPage) {
  if (name === 'get_status') return text(JSON.stringify(await page.read()));
  let draft: Draft;
  let id: string | undefined;
  if (name === 'post_incident') {
    draft = toDraft(sent);
    // An agent that lost the answer to its post tries again, and that must not publish a second one.
    const open = (await page.read()).incidents.find(
      ({ title, updates }) => title === draft.title && updates[0].state !== 'resolved',
    );
    if (open) return text(`Incident ${open.id} is open with this title. Use update_incident.`, true);
  } else if (name === 'update_incident') {
    id = String(sent.id);
    const current = await page.find(id);
    if (!current) return text('No incident has this ID.', true);
    draft = toDraft(sent, { ...current, state: '' });
  } else return null;
  const result = await page.publish(draft, id);
  return 'refusal' in result ? text(result.refusal, true) : text(`Published as incident ${result.id}.`);
}

/** Answers one MCP request. The caller has checked the token, which allows `scopes` and nothing else. */
export async function answerMcp(request: Request, scopes: Set<string>, page: StatusPage): Promise<Response> {
  if (request.method !== 'POST') return new Response(null, { status: 405, headers: { Allow: 'POST' } });
  const message = await request.json<any>().catch(() => null);
  const error = (code: number, reason: string, status = 200) =>
    Response.json({ jsonrpc: '2.0', id: message?.id ?? null, error: { code, message: reason } }, { status });
  if (typeof message?.method !== 'string') return error(-32600, 'Send one JSON-RPC request.', 400);
  if (message.id === undefined) return new Response(null, { status: 202 });

  const { method } = message;
  const params = message.params ?? {};
  let result: object | null = null;
  if (method === 'initialize')
    result = {
      protocolVersion: VERSIONS.includes(params.protocolVersion) ? params.protocolVersion : VERSIONS[0],
      capabilities: { tools: {} },
      serverInfo: { name: 'xenon-status', version: '1.0.0' },
      instructions: INSTRUCTIONS,
    };
  else if (method === 'ping') result = {};
  else if (method === 'tools/list') result = { tools: TOOLS.filter(({ name }) => scopes.has(SCOPE_OF[name])) };
  else if (method === 'tools/call') {
    if (Object.hasOwn(SCOPE_OF, params.name) && !scopes.has(SCOPE_OF[params.name]))
      return error(-32602, `This token does not allow ${SCOPE_OF[params.name]}.`);
    result = await callTool(params.name, params.arguments ?? {}, page);
    if (!result) return error(-32602, 'No tool has this name.');
  }
  return result ? Response.json({ jsonrpc: '2.0', id: message.id, result }) : error(-32601, 'Not supported.');
}
