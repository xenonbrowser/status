// Creates and revokes what lets someone in. The Worker cannot do any of it: this writes to its database with the
// Cloudflare access of whoever runs it. Only hashes leave this process, except for the one line it prints.
import { execFileSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { parseArgs } from 'node:util';
import { SCOPES } from '../src/scopes.ts';
import { STATUS_URL } from '../src/services.ts';

const CODE_MINUTES = 15;
/** Where `pnpm dev` runs the admin page. */
const LOCAL_URL = 'http://localhost:8787';
const MAX_DAYS = 90;
const USAGE = `pnpm admin <command> [--remote]

  code                                          Print a link that registers one passkey within ${CODE_MINUTES} minutes
  token <name> --scopes <scope,...> [--days n]  Print a new token for /mcp, valid for 30 days or at most ${MAX_DAYS}
  list                                          Passkeys, open sessions and tokens
  revoke-token <name>
  revoke-passkey <id | all>                     Also ends its sessions
  end-sessions

--remote acts on the live page. Without it, on the local database.

Scopes:
${Object.entries(SCOPES)
  .map(([scope, meaning]) => `  ${scope.padEnd(24)}${meaning}`)
  .join('\n')}`;

/** What a command runs on the database, and the secret it prints. */
export interface Change {
  sql: string[];
  secret?: string;
}

const hashOf = (secret: string) => createHash('sha256').update(secret).digest('hex');

/** Everything that ends up inside a statement passes through here. */
function plain(value: string | undefined, pattern: RegExp, what: string): string {
  if (!value || !pattern.test(value)) throw new Error(what);
  return value;
}
const nameOf = (value?: string) =>
  plain(value, /^[a-z0-9][a-z0-9-]{0,39}$/, 'Name the token in lower-case letters, digits and dashes.');

export function change(command: string | undefined, target?: string, scopes = '', days = '30'): Change {
  switch (command) {
    case 'code': {
      const code = randomBytes(16).toString('hex');
      return {
        // Only the newest code works.
        sql: [
          'DELETE FROM registration_codes',
          `INSERT INTO registration_codes (hash, expires_at) VALUES ('${hashOf(code)}', unixepoch() + ${CODE_MINUTES * 60})`,
        ],
        secret: code.match(/.{4}/g)!.join('-'),
      };
    }
    case 'token': {
      const name = nameOf(target);
      const wanted = scopes.split(',').filter(Boolean);
      const unknown = wanted.find((scope) => !Object.hasOwn(SCOPES, scope));
      if (!wanted.length || unknown) throw new Error(unknown ? `No scope is named ${unknown}.` : 'Give --scopes.');
      if (!/^\d+$/.test(days) || Number(days) < 1 || Number(days) > MAX_DAYS)
        throw new Error(`--days goes from 1 to ${MAX_DAYS}.`);
      const token = `xst_${randomBytes(32).toString('base64url')}`;
      return {
        sql: [
          'DELETE FROM mcp_tokens WHERE expires_at <= unixepoch()',
          `INSERT INTO mcp_tokens (name, hash, scopes, created_at, expires_at)
           VALUES ('${name}', '${hashOf(token)}', '${JSON.stringify(wanted)}', unixepoch(), unixepoch() + ${Number(days) * 86400})`,
        ],
        secret: token,
      };
    }
    case 'revoke-token':
      return { sql: [`DELETE FROM mcp_tokens WHERE name = '${nameOf(target)}' RETURNING name`] };
    case 'revoke-passkey': {
      const id = plain(target, /^(all|\d+)$/, 'Give the ID from `pnpm admin list`, or all.');
      return { sql: [`DELETE FROM passkeys${id === 'all' ? '' : ` WHERE id = ${id}`} RETURNING id`] };
    }
    case 'end-sessions':
      return { sql: ['DELETE FROM sessions RETURNING passkey_id'] };
    default:
      throw new Error(USAGE);
  }
}

const LISTS = {
  Passkeys: `SELECT id, datetime(created_at, 'unixepoch') AS created, datetime(used_at, 'unixepoch') AS used FROM passkeys`,
  Sessions: `SELECT passkey_id AS passkey, datetime(created_at, 'unixepoch') AS started, datetime(expires_at, 'unixepoch') AS ends
    FROM sessions WHERE expires_at > unixepoch()`,
  Tokens: `SELECT name, scopes, datetime(created_at, 'unixepoch') AS created, datetime(expires_at, 'unixepoch') AS ends,
    expires_at <= unixepoch() AS expired FROM mcp_tokens ORDER BY name`,
};

function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: { remote: { type: 'boolean' }, scopes: { type: 'string' }, days: { type: 'string' } },
  });
  const [command, target] = positionals;
  const run = (sql: string[]) =>
    JSON.parse(
      execFileSync(
        'wrangler',
        [
          'd1',
          'execute',
          'DB',
          values.remote ? '--remote' : '--local',
          '--yes',
          '--json',
          '--command',
          sql.join(';\n'),
        ],
        { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] },
      ),
    ) as { results: object[] }[];

  if (command === 'list') {
    const results = run(Object.values(LISTS));
    for (const [i, title] of Object.keys(LISTS).entries()) {
      console.log(title);
      if (results[i].results.length) console.table(results[i].results);
      else console.log('  None\n');
    }
    return;
  }
  const { sql, secret } = change(command, target, values.scopes, values.days);
  const [removed] = run(sql);
  const link = `${values.remote ? STATUS_URL : LOCAL_URL}/admin/register?code=${secret}`;
  console.log(command === 'code' ? link : (secret ?? `Removed ${removed.results.length}.`));
}

if (import.meta.main) {
  try {
    main();
  } catch (error) {
    // Wrangler gives its reason as JSON on the output this process reads.
    const { stdout, message } = error as Error & { stdout?: string };
    console.error(stdout || message);
    process.exitCode = 1;
  }
}
