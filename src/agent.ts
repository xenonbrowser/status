import type { Env } from './env';
import { titleOf } from './services';

const TIMEOUT_MS = 5000;
/** A shorter outage starts nobody. */
const CALL_AFTER = 3 * 60;
/** The least time between two calls, so a service that keeps failing does not start one agent after another. */
const PAUSE = 30 * 60;

/**
 * Starts one agent for the outages that last, through the owner's webhook. No other is called while an outage it was
 * called for is open. A call that is not accepted leaves no mark, so the next run repeats it with the same ID.
 */
export async function callAgent(env: Env, now: number): Promise<void> {
  if (!env.AGENT_URL || !env.AGENT_SECRET) return;
  const { results } = await env.DB.prepare(
    `SELECT id, service_id, started_at FROM outages
     WHERE ended_at IS NULL AND started_at <= ? AND NOT EXISTS (
       SELECT 1 FROM outages WHERE agent_called_at IS NOT NULL AND (ended_at IS NULL OR agent_called_at > ?))
     ORDER BY id`,
  )
    .bind(now - CALL_AFTER, now - PAUSE)
    .all<{ id: number; service_id: string; started_at: number }>();
  if (!results.length) return;

  const body = JSON.stringify({
    id: `outage-${results[0].id}`,
    services: results.map((outage) => titleOf(outage.service_id)),
    since: new Date(results[0].started_at * 1000).toISOString(),
  });
  const response = await fetch(env.AGENT_URL, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Status-Signature': `sha256=${await sign(body, env.AGENT_SECRET)}`,
    },
    body,
    signal: AbortSignal.timeout(TIMEOUT_MS),
  }).catch(() => null);
  await response?.body?.cancel();
  // The address holds a key of its own, so it is not logged.
  if (!response?.ok) return console.warn(`The agent's webhook answered ${response?.status ?? 'nothing'}`);
  await env.DB.prepare('UPDATE outages SET agent_called_at = ? WHERE ended_at IS NULL').bind(now).run();
}

async function sign(body: string, secret: string): Promise<string> {
  const encoder = new TextEncoder();
  const algorithm = { name: 'HMAC', hash: 'SHA-256' };
  const key = await crypto.subtle.importKey('raw', encoder.encode(secret), algorithm, false, ['sign']);
  const signature = new Uint8Array(await crypto.subtle.sign('HMAC', key, encoder.encode(body)));
  return Array.from(signature, (byte) => byte.toString(16).padStart(2, '0')).join('');
}
