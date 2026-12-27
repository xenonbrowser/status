// An authenticator with one passkey, built on Node's own cryptography.
import { createHash, generateKeyPairSync, randomBytes, sign } from 'node:crypto';

export const ORIGIN = 'https://status.xenonbrowser.com';
const sha256 = (data: string | Buffer) => createHash('sha256').update(data).digest();

/** What a test can make this authenticator, or the page it signs for, get wrong. */
export interface Fault {
  origin?: string;
  /** The site the authenticator signs for. */
  site?: string;
  type?: string;
  /** Leaves out the check of the person. */
  unverified?: boolean;
  crossOrigin?: boolean;
}

export class Authenticator {
  readonly id = randomBytes(16);
  readonly #keys = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  /** Synced passkeys always send 0. */
  counter = 0;

  #answer(type: string, challenge: string, flags: number, extra: Buffer, fault: Fault) {
    const clientData = Buffer.from(
      JSON.stringify({
        type: fault.type ?? type,
        challenge: Buffer.from(challenge).toString('base64url'),
        origin: fault.origin ?? ORIGIN,
        crossOrigin: fault.crossOrigin ?? false,
      }),
    );
    const counter = Buffer.alloc(4);
    counter.writeUInt32BE(this.counter);
    const site = sha256(fault.site ?? new URL(ORIGIN).hostname);
    const data = Buffer.concat([site, Buffer.from([flags | (fault.unverified ? 0x01 : 0x05)]), counter, extra]);
    return { clientData, data };
  }

  create(challenge: string, fault: Fault = {}): Record<string, string> {
    const { x, y } = this.#keys.publicKey.export({ format: 'jwk' });
    const key = Buffer.concat([
      Buffer.from('a5010203262001215820', 'hex'),
      Buffer.from(x!, 'base64url'),
      Buffer.from('225820', 'hex'),
      Buffer.from(y!, 'base64url'),
    ]);
    const extra = Buffer.concat([Buffer.alloc(16), Buffer.from([0, this.id.length]), this.id, key]);
    const { clientData, data } = this.#answer('webauthn.create', challenge, 0x40, extra, fault);
    return { clientData: clientData.toString('base64url'), authenticatorData: data.toString('base64url') };
  }

  get(challenge: string, fault: Fault = {}): Record<string, string> {
    const { clientData, data } = this.#answer('webauthn.get', challenge, 0, Buffer.alloc(0), fault);
    const signature = sign('sha256', Buffer.concat([data, sha256(clientData)]), this.#keys.privateKey);
    return {
      id: this.id.toString('base64url'),
      clientData: clientData.toString('base64url'),
      authenticatorData: data.toString('base64url'),
      signature: signature.toString('base64url'),
    };
  }
}
