import { IMPACTS, STATES } from './model';
import { SERVICES } from './services';

// What must never reach the public page: addresses, identifiers, links and anything shaped like a key or token.
const forbidden: [RegExp, string][] = [
  [/[^\s@]+@[^\s@]+\.[^\s@]+/, 'an email address'],
  [/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i, 'an identifier'],
  [/\b\d{1,3}(?:\.\d{1,3}){3}\b/, 'a network address'],
  [/\b[0-9a-f]{0,4}(?::[0-9a-f]{0,4}){2,7}\b/i, 'a network address'],
  [/[a-z][a-z0-9+.-]*:\/\//i, 'a link'],
  [/[A-Za-z0-9_-]{24,}/, 'a key or token'],
];

/** The incident form's fields as they were sent, so a refused form can be shown again. */
export interface Draft {
  title: string;
  impact: string;
  components: string[];
  state: string;
  message: string;
}

/** Why the draft cannot be published, or null. */
export function refuse(draft: Draft): string | null {
  for (const [name, value, max] of [
    ['Title', draft.title, 120],
    ['Message', draft.message, 500],
  ] as const) {
    if (!value || value.length > max) return `${name} needs 1 to ${max} characters.`;
    for (const [pattern, what] of forbidden) if (pattern.test(value)) return `${name} must not contain ${what}.`;
  }
  if (!Object.hasOwn(IMPACTS, draft.impact)) return 'Choose an impact.';
  if (!Object.hasOwn(STATES, draft.state)) return 'Choose a state.';
  if (!draft.components.length) return 'Choose at least one service.';
  if (draft.components.some((id) => !SERVICES.some((service) => service.id === id))) return 'Choose a listed service.';
  return null;
}

/**
 * Posts a new incident, or an update to `id`. The draft must have passed `refuse`. A note on a resolved incident keeps
 * the time it was resolved, and any other state opens it again. Returns the incident's ID.
 */
export async function postIncident(db: D1Database, draft: Draft, now: number, id?: string): Promise<string> {
  const incidentId = id ?? `${new Date(now * 1000).toISOString().slice(0, 10)}-${crypto.randomUUID().slice(0, 8)}`;
  await db.batch([
    db
      .prepare(
        `INSERT INTO incidents (id, title, impact, components, resolved_at) VALUES (?, ?, ?, ?, ?)
         ON CONFLICT (id) DO UPDATE SET title = excluded.title, impact = excluded.impact,
           components = excluded.components,
           resolved_at = CASE WHEN excluded.resolved_at IS NULL THEN NULL ELSE COALESCE(resolved_at, excluded.resolved_at) END`,
      )
      .bind(
        incidentId,
        draft.title,
        draft.impact,
        JSON.stringify(draft.components),
        draft.state === 'resolved' ? now : null,
      ),
    db
      .prepare('INSERT INTO incident_updates (incident_id, state, message, at) VALUES (?, ?, ?, ?)')
      .bind(incidentId, draft.state, draft.message, now),
  ]);
  return incidentId;
}

export async function deleteIncident(db: D1Database, id: string): Promise<void> {
  await db.prepare('DELETE FROM incidents WHERE id = ?').bind(id).run();
}
