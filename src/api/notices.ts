import type { Context } from 'hono';
import type { Env, IncidentUpdateStatus } from '../types';
import * as db from '../db';

const UPDATE_STATUSES: IncidentUpdateStatus[] = ['investigating', 'identified', 'monitoring', 'update'];

function validUpdateStatus(value: unknown): IncidentUpdateStatus {
  return UPDATE_STATUSES.includes(value as IncidentUpdateStatus) ? (value as IncidentUpdateStatus) : 'update';
}

async function optionalJson<T>(c: Context): Promise<T | null> {
  try {
    return await c.req.json<T>();
  } catch {
    return null;
  }
}

export async function listNotices(c: Context<{ Bindings: Env }>) {
  const id = c.req.param('id')!;
  const notices = await db.getAllNotices(c.env.DB, id);
  return c.json(notices);
}

export async function createNotice(c: Context<{ Bindings: Env }>) {
  const pageId = c.req.param('id')!;
  const body = await c.req.json<{
    title?: string;
    message?: string;
    initial_update?: string;
    status?: IncidentUpdateStatus;
    update_status?: IncidentUpdateStatus;
    severity?: string;
  }>();
  const title = (body.title ?? body.message ?? '').trim();
  if (!title) return c.json({ error: 'title required' }, 400);
  const initialStatus = body.status ?? body.update_status ?? 'investigating';
  if (!UPDATE_STATUSES.includes(initialStatus)) {
    return c.json({ error: 'invalid incident status' }, 400);
  }
  const severity = (['info', 'warning', 'critical'] as const).includes(body.severity as never)
    ? (body.severity as 'info' | 'warning' | 'critical')
    : 'info';
  const id = crypto.randomUUID();
  const initialMessage = (body.initial_update ?? body.message ?? title).trim();
  await db.createNotice(
    c.env.DB,
    { id, status_page_id: pageId, message: title, severity },
    initialMessage
      ? {
          id: crypto.randomUUID(),
          status: initialStatus,
          message: initialMessage,
        }
      : undefined,
  );
  return c.json({ id }, 201);
}

export async function createNoticeUpdate(c: Context<{ Bindings: Env }>) {
  const pageId = c.req.param('id')!;
  const noticeId = c.req.param('noticeId')!;
  const notice = await db.getNotice(c.env.DB, pageId, noticeId);
  if (!notice) return c.json({ error: 'Incident not found' }, 404);
  if (notice.resolved_at) return c.json({ error: 'Incident is already resolved' }, 409);

  const body = await c.req.json<{ message?: string; status?: IncidentUpdateStatus }>();
  const message = (body.message ?? '').trim();
  if (!message) return c.json({ error: 'message required' }, 400);
  if (body.status && !UPDATE_STATUSES.includes(body.status)) {
    return c.json({ error: 'invalid incident status' }, 400);
  }
  const id = crypto.randomUUID();
  const created = await db.createNoticeUpdate(c.env.DB, pageId, {
    id,
    notice_id: noticeId,
    status: validUpdateStatus(body.status),
    message,
  });
  if (!created) return c.json({ error: 'Incident is already resolved' }, 409);
  return c.json({ id }, 201);
}

export async function resolveNotice(c: Context<{ Bindings: Env }>) {
  const pageId = c.req.param('id')!;
  const noticeId = c.req.param('noticeId')!;
  const notice = await db.getNotice(c.env.DB, pageId, noticeId);
  if (!notice) return c.json({ error: 'Incident not found' }, 404);
  if (notice.resolved_at) return c.json({ ok: true, already_resolved: true });

  const body = await optionalJson<{ message?: string }>(c);
  const message = body?.message?.trim() || 'This incident has been resolved.';
  const resolved = await db.resolveNotice(c.env.DB, pageId, noticeId, { id: crypto.randomUUID(), message });
  return c.json({ ok: true, ...(resolved ? {} : { already_resolved: true }) });
}

export async function deleteNotice(c: Context<{ Bindings: Env }>) {
  const pageId = c.req.param('id')!;
  const noticeId = c.req.param('noticeId')!;
  const notice = await db.getNotice(c.env.DB, pageId, noticeId);
  if (!notice) return c.json({ error: 'Incident not found' }, 404);
  await db.deleteNotice(c.env.DB, noticeId);
  return c.json({ ok: true });
}
