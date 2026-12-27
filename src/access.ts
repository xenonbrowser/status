// Who may open the admin page and call /mcp. A caller without a valid code or passkey never causes a write here, so
// nobody can use up the writes the checks need.
import { sha256 } from 'hono/utils/crypto';
import { timingSafeEqual } from 'hono/utils/buffer';
import type { Env } from './env';
import { SHARED_TOKEN_SCOPES, type Scope } from './scopes';
import { STATUS_URL } from './services';
import { challengeOf, newPasskey, toBase64Url, verifySignature, type Answer, type Passkey } from './webauthn';

/** Seconds. */
export const SESSION_LASTS = 3600;
const CHALLENGE_LASTS = 300;

const originOf = (env: Env) => env.ADMIN_ORIGIN ?? STATUS_URL;
const siteOf = (env: Env) => new URL(originOf(env)).hostname;
const hashOf = async (secret: string) => (await sha256(secret))!;
const hashOfCode = (code: string) => hashOf(code.toLowerCase().replace(/[^0-9a-f]/g, ''));

// --- challenges ------------------------------------------------------------

async function markOf(db: D1Database, text: string): Promise<string> {
  const encoder = new TextEncoder();
  const secret = await db.prepare('SELECT key FROM challenge_key').first<string>('key');
  const algorithm = { name: 'HMAC', hash: 'SHA-256' };
  const key = await crypto.subtle.importKey('raw', encoder.encode(secret!), algorithm, false, ['sign']);
  return toBase64Url(new Uint8Array(await crypto.subtle.sign('HMAC', key, encoder.encode(text))));
}

/** A challenge says when it expires and is marked for one purpose, so the Worker knows its own again. */
async function newChallenge(db: D1Database, purpose: string, now: number): Promise<string> {
  const content = `${now + CHALLENGE_LASTS}.${crypto.randomUUID()}`;
  return `${content}.${await markOf(db, `${purpose}.${content}`)}`;
}

async function isOurs(db: D1Database, challenge: string, purpose: string, now: number): Promise<boolean> {
  const [expiresAt, id, mark = ''] = challenge.split('.');
  return Number(expiresAt) > now && (await timingSafeEqual(mark, await markOf(db, `${purpose}.${expiresAt}.${id}`)));
}

// --- registration ----------------------------------------------------------

const forCode = (hash: string) => `register.${hash}`;

/** What the browser needs to create a passkey, or null without a valid code. The code stays valid until it is used. */
export async function registrationOptions(env: Env, code: string, now: number) {
  const hash = await hashOfCode(code);
  const found = await env.DB.prepare('SELECT 1 FROM registration_codes WHERE hash = ? AND expires_at > ?')
    .bind(hash, now)
    .first();
  if (!found) return null;
  return {
    challenge: await newChallenge(env.DB, forCode(hash), now),
    rp: { id: siteOf(env), name: 'Xenon Status' },
    // One account, so a password manager replaces its older passkey for this page.
    user: { id: 'owner', name: 'Status admin', displayName: 'Status admin' },
    pubKeyCredParams: [{ type: 'public-key', alg: -7 }],
    authenticatorSelection: { residentKey: 'required', requireResidentKey: true, userVerification: 'required' },
    attestation: 'none',
  };
}

/** Stores the passkey and uses up the code in one step. It signs nobody in. */
export async function register(env: Env, code: string, answer: Answer, now: number): Promise<boolean> {
  const hash = await hashOfCode(code);
  if (!(await isOurs(env.DB, challengeOf(answer), forCode(hash), now))) return false;
  const passkey = await newPasskey(answer, originOf(env));
  if (!passkey) return false;
  const [stored] = await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO passkeys (credential_id, public_key, counter, created_at)
       SELECT ?, ?, ?, ? FROM registration_codes WHERE hash = ? AND expires_at > ?
       ON CONFLICT (credential_id) DO NOTHING`,
    ).bind(passkey.credential_id, passkey.public_key, passkey.counter, now, hash, now),
    env.DB.prepare('DELETE FROM registration_codes WHERE hash = ?').bind(hash),
  ]);
  return stored.meta.changes > 0;
}

// --- sessions --------------------------------------------------------------

/** What the browser needs to sign in. It names no passkey, because anyone can ask. */
export const signInOptions = async (env: Env, now: number) => ({
  challenge: await newChallenge(env.DB, 'sign-in', now),
  rpId: siteOf(env),
  userVerification: 'required',
});

/** Starts a session and ends the one before, or returns null. The caller gives the browser what this returns. */
export async function signIn(env: Env, answer: Answer, before: string | undefined, now: number) {
  const db = env.DB;
  const challenge = challengeOf(answer);
  if (!(await isOurs(db, challenge, 'sign-in', now))) return null;
  const passkey = await db
    .prepare('SELECT id, credential_id, public_key, counter FROM passkeys WHERE credential_id = ?')
    .bind(answer.id)
    .first<Passkey & { id: number }>();
  const counter = passkey && (await verifySignature(answer, passkey, originOf(env)));
  if (!passkey || counter === null) return null;
  // On its own and before the session, so that of two equal answers only one gets through.
  const first = await db
    .prepare('INSERT OR IGNORE INTO used_challenges (challenge, expires_at) VALUES (?, ?)')
    .bind(challenge, now + CHALLENGE_LASTS)
    .run();
  if (!first.meta.changes) return null;
  const session = toBase64Url(crypto.getRandomValues(new Uint8Array(32)));
  await db.batch([
    db.prepare('UPDATE passkeys SET counter = ?, used_at = ? WHERE id = ?').bind(counter, now, passkey.id),
    db
      .prepare('INSERT INTO sessions (hash, passkey_id, created_at, expires_at) VALUES (?, ?, ?, ?)')
      .bind(await hashOf(session), passkey.id, now, now + SESSION_LASTS),
    db.prepare('DELETE FROM sessions WHERE hash = ? OR expires_at <= ?').bind(await hashOf(before ?? ''), now),
    db.prepare('DELETE FROM used_challenges WHERE expires_at <= ?').bind(now),
  ]);
  return session;
}

export async function signOut(env: Env, session: string): Promise<void> {
  await env.DB.prepare('DELETE FROM sessions WHERE hash = ?')
    .bind(await hashOf(session))
    .run();
}

/** When this session's passkey was used, or null without a valid session, and whether there is any passkey yet. */
export async function readAccess(env: Env, session: string | undefined, now: number) {
  const row = await env.DB.prepare(
    `SELECT EXISTS (SELECT 1 FROM passkeys) AS registered,
       (SELECT created_at FROM sessions WHERE hash = ? AND expires_at > ?) AS signedInAt`,
  )
    .bind(await hashOf(session ?? ''), now)
    .first<{ registered: number; signedInAt: number | null }>();
  return { registered: Boolean(row?.registered), signedInAt: row?.signedInAt ?? null };
}

// --- agents ----------------------------------------------------------------

/** What a token for /mcp allows, or null when it is not valid. */
export async function scopesOf(env: Env, token: string, now: number): Promise<Set<string> | null> {
  if (env.MCP_TOKEN && (await timingSafeEqual(token, env.MCP_TOKEN))) return new Set<Scope>(SHARED_TOKEN_SCOPES);
  const scopes = await env.DB.prepare('SELECT scopes FROM mcp_tokens WHERE hash = ? AND expires_at > ?')
    .bind(await hashOf(token), now)
    .first<string>('scopes');
  return scopes === null ? null : new Set(JSON.parse(scopes) as string[]);
}
