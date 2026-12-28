# Access

The owner's passkeys open the admin page. Agents call `/mcp` with tokens. The Worker can create neither a registration
code nor a token: `pnpm admin` writes both to the database, with the Cloudflare access of whoever runs it.

Add `--remote` to act on the live page. That needs `wrangler login`, or the variables a
[deployment by hand](../README.md#deploy) needs. Without it, a command acts on the local database that `pnpm dev` uses.
A link or token is printed once and stored only as a hash, so keep it out of tickets, chats and logs.

## Register a passkey

1. Run `pnpm admin code --remote`. It prints a link that works once, for 15 minutes, and replaces any link before it.
2. Open the link and create the passkey. Without a valid link, `/admin/register` answers 404, and no page mentions it.
3. Sign in with the passkey. The link itself signs nobody in.

The same steps add a passkey for another device. A password manager keeps one passkey for this page, so a new one
replaces the one it had.

## Sessions

A session lasts an hour. Deleting an incident needs a passkey used in the last five minutes. When a form is sent too
late, the page asks for the passkey and then sends the form again. Signing out ends the session on the server, and
`pnpm admin end-sessions --remote` ends all of them.

## Lose a device, or every passkey

1. Run `pnpm admin list --remote` and note the ID of the lost passkey.
2. Run `pnpm admin revoke-passkey <id> --remote`, or `all` in place of the ID. This also ends its sessions.
3. If no passkey is left, register one with a new link.

Whoever can write to the database can register a passkey, so when Cloudflare access itself may be lost, revoke that
first.

## Tokens for `/mcp`

```sh
pnpm admin token <name> --scopes status:read,incidents:post,incidents:update --days 30 --remote
```

Give each agent and device its own token, with only the scopes it needs. A token lasts at most 90 days. `list` names
every token with its scopes and its end. `pnpm admin revoke-token <name> --remote` ends one at once.

| Scope | Allows |
| --- | --- |
| `status:read` | `get_status`, which includes the private check details |
| `incidents:post` | `post_incident` |
| `incidents:update` | `update_incident`, on existing incidents |
| `announcements:draft`, `announcements:preview`, `announcements:submit`, `announcements:health` | Nothing yet. No incident scope includes them. |

A tool without a scope in `src/mcp.ts` can be neither seen nor called.

## Move from the shared keys

**Admin page.** The former admin key opens nothing. After the deployment that brings passkeys, the admin page stays
closed until the owner registers one. The public page, the checks, the alerts and `/mcp` go on meanwhile. Then delete the
unused secret with `wrangler secret delete ADMIN_KEY`.

**Agents.** The shared `MCP_TOKEN` still reads the status and posts, updates and resolves incidents, and never gains
another right. The owner decides when to move:

1. Create a token for each agent, the one that an outage starts included, and put it in that agent's settings.
2. Check that each agent can call `get_status`.
3. Run `wrangler secret delete MCP_TOKEN`. To go back, set the secret again.
