// The checks WebAuthn asks of a server, for passkeys that sign with ES256 and give no attestation. The usual library
// for this brings a certificate parser that such passkeys never need.

const ES256 = { name: 'ECDSA', namedCurve: 'P-256', hash: 'SHA-256' };
/** The one way an authenticator encodes a P-256 key: this, 32 bytes of x, `KEY_MIDDLE`, 32 bytes of y. */
const KEY_START = [0xa5, 0x01, 0x02, 0x03, 0x26, 0x20, 0x01, 0x21, 0x58, 0x20];
const KEY_MIDDLE = [0x22, 0x58, 0x20];
const PRESENT = 0x01;
const VERIFIED = 0x04;
const HAS_KEY = 0x40;

/** What the browser returns, each field in base64url. */
export interface Answer {
  id: string;
  clientData: string;
  authenticatorData: string;
  signature: string;
}

export interface Passkey {
  credential_id: string;
  /** The uncompressed point, in base64url. */
  public_key: string;
  counter: number;
}

export const toBase64Url = (bytes: Uint8Array) =>
  btoa(String.fromCharCode(...bytes))
    .replaceAll('+', '-')
    .replaceAll('/', '_')
    .replace(/=+$/, '');
const fromBase64Url = (text: string) =>
  Uint8Array.from(atob(text.replaceAll('-', '+').replaceAll('_', '/')), (char) => char.charCodeAt(0));
const sha256 = async (bytes: Uint8Array<ArrayBuffer>) => new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
const same = (bytes: Uint8Array, expected: ArrayLike<number>) =>
  bytes.length === expected.length && bytes.every((byte, i) => byte === expected[i]);

/** The challenge an answer claims to be for, which the caller has to check. */
export function challengeOf(answer: Answer): string {
  try {
    const { challenge } = JSON.parse(new TextDecoder().decode(fromBase64Url(answer.clientData)));
    return new TextDecoder().decode(fromBase64Url(challenge));
  } catch {
    return '';
  }
}

/** The authenticator's data, or null unless it comes from this site and the person was verified. */
async function read(answer: Answer, type: 'webauthn.create' | 'webauthn.get', origin: string) {
  const clientData = JSON.parse(new TextDecoder().decode(fromBase64Url(answer.clientData)));
  if (clientData.type !== type || clientData.origin !== origin || clientData.crossOrigin === true) return null;
  const data = fromBase64Url(answer.authenticatorData);
  const site = await sha256(new TextEncoder().encode(new URL(origin).hostname));
  if (data.length < 37 || !same(data.slice(0, 32), site)) return null;
  if (!(data[32] & PRESENT) || !(data[32] & VERIFIED)) return null;
  return { data, flags: data[32], counter: new DataView(data.buffer).getUint32(33) };
}

/** The passkey a browser created, or null when the answer does not hold up. */
export async function newPasskey(answer: Answer, origin: string): Promise<Passkey | null> {
  try {
    const found = await read(answer, 'webauthn.create', origin);
    if (!found || !(found.flags & HAS_KEY)) return null;
    const { data, counter } = found;
    const keyAt = 55 + new DataView(data.buffer).getUint16(53);
    const part = (from: number, to: number) => data.slice(keyAt + from, keyAt + to);
    if (!same(part(0, 10), KEY_START) || !same(part(42, 45), KEY_MIDDLE)) return null;
    const point = new Uint8Array([4, ...part(10, 42), ...part(45, 77)]);
    // Refuses a point that is not on the curve.
    await crypto.subtle.importKey('raw', point, ES256, false, ['verify']);
    return { credential_id: toBase64Url(data.slice(55, keyAt)), public_key: toBase64Url(point), counter };
  } catch {
    return null;
  }
}

/** The passkey's new counter when it signed this answer, or null. */
export async function verifySignature(answer: Answer, passkey: Passkey, origin: string): Promise<number | null> {
  try {
    const found = await read(answer, 'webauthn.get', origin);
    if (!found) return null;
    // Synced passkeys always send 0. Any other counter that does not grow means a copied passkey.
    if ((found.counter || passkey.counter) && found.counter <= passkey.counter) return null;
    const key = await crypto.subtle.importKey('raw', fromBase64Url(passkey.public_key), ES256, false, ['verify']);
    const signed = new Uint8Array([...found.data, ...(await sha256(fromBase64Url(answer.clientData)))]);
    const signature = fromDer(fromBase64Url(answer.signature));
    return (await crypto.subtle.verify(ES256, key, signature, signed)) ? found.counter : null;
  } catch {
    return null;
  }
}

/** Authenticators sign in DER, a list of two numbers. Web Crypto wants both at 32 bytes, side by side. */
function fromDer(der: Uint8Array): Uint8Array<ArrayBuffer> {
  const raw = new Uint8Array(64);
  let at = 2;
  for (const end of [32, 64]) {
    const number = der.slice(at + 2, at + 2 + der[at + 1]);
    const digits = number.slice(Math.max(0, number.length - 32));
    raw.set(digits, end - digits.length);
    at += 2 + number.length;
  }
  return raw;
}
