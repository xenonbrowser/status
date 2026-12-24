import type { Env } from './env';
import { formatTime } from './model';
import { CHECKS, STATUS_URL, titleOf } from './services';

const TIMEOUT_MS = 5000;

interface Outage {
  id: number;
  service_id: string;
  status: 'outage' | 'degraded' | 'unknown';
  started_at: number;
  ended_at: number | null;
  detail: string | null;
  item_id: string | null;
  alert: 'new' | 'sending' | 'open';
}

const TITLES = {
  outage: (service: string) => `${service} is down`,
  degraded: (service: string) => `${service} is degraded`,
  unknown: (service: string) => `${service} has no recent check result`,
};

/**
 * Opens a Cowtail item for each new outage and resolves it when the outage ends. Whatever does not arrive stays in
 * `outages` and is tried again on the next run.
 */
export async function sendAlerts(env: Env): Promise<void> {
  if (!env.COWTAIL_URL || !env.COWTAIL_TOKEN) return;
  const { results } = await env.DB.prepare(
    `SELECT id, service_id, status, started_at, ended_at, detail, item_id, alert FROM outages
     WHERE alert <> 'closed' AND (alert <> 'open' OR ended_at IS NOT NULL) ORDER BY id LIMIT 10`,
  ).all<Outage>();
  await Promise.all(results.map((outage) => sendAlert(env, outage)));
}

async function sendAlert(env: Env, outage: Outage): Promise<void> {
  const itemId = outage.item_id ?? (await openItem(env, outage));
  if (!itemId || outage.ended_at === null) return;
  const response = await post(env, `/api/items/${encodeURIComponent(itemId)}/events`, {
    type: 'state_changed',
    to: 'resolved',
    reason: `Over since ${formatTime(outage.ended_at)}`,
  });
  await response?.body?.cancel();
  // 409: the owner already closed the item. 404: it no longer exists.
  if (response?.ok || response?.status === 409 || response?.status === 404)
    await env.DB.prepare("UPDATE outages SET alert = 'closed' WHERE id = ?").bind(outage.id).run();
}

/** The new item's ID, or null when Cowtail did not confirm one. */
async function openItem(env: Env, outage: Outage): Promise<string | null> {
  const db = env.DB;
  // Written before the request: if this run dies, or the answer is lost, an item may exist that only a repeat with the
  // same key can find.
  const claimed = await db
    .prepare("UPDATE outages SET alert = 'sending' WHERE id = ? AND alert IN ('new', 'sending')")
    .bind(outage.id)
    .run();
  if (!claimed.meta.changes) return null;
  const response = await post(env, '/api/items', {
    kind: 'failure',
    // An outage that is already over is only being closed properly, so it can wait.
    urgency: outage.status === 'outage' && outage.ended_at === null ? 'now' : 'today',
    title:
      outage.service_id === CHECKS ? 'Status checks have stopped' : TITLES[outage.status](titleOf(outage.service_id)),
    body: `Since ${formatTime(outage.started_at)}.${outage.detail ? `\n\n${outage.detail}` : ''}`,
    links: [{ label: 'Status page', url: STATUS_URL }],
    dedupeKey: `${outage.service_id}:${outage.id}`,
  });
  if (response?.ok) {
    const { id } = await response.json<{ id?: string }>().catch(() => ({ id: undefined }));
    if (!id) return null;
    await db.prepare("UPDATE outages SET alert = 'open', item_id = ? WHERE id = ?").bind(id, outage.id).run();
    return id;
  }
  await response?.body?.cancel();
  // A gateway's timeout says nothing about whether the request arrived. Any other refusal means it did not.
  if (response && response.status !== 504 && response.status !== 524 && outage.alert === 'new')
    await db
      .prepare(
        `UPDATE outages SET alert = CASE WHEN ended_at IS NULL THEN 'new' ELSE 'closed' END
         WHERE id = ? AND alert = 'sending'`,
      )
      .bind(outage.id)
      .run();
  return null;
}

/** Null when no answer came. Neither the address nor the token is logged. */
async function post(env: Env, path: string, body: object): Promise<Response | null> {
  const response = await fetch(`${env.COWTAIL_URL}${path}`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${env.COWTAIL_TOKEN}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  }).catch(() => null);
  if (!response?.ok) console.warn(`Cowtail answered ${response?.status ?? 'nothing'}`);
  return response;
}
