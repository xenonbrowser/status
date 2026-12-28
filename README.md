# Xenon Status

The public status page for Xenon services. A Cloudflare Worker checks each service every minute, keeps 90 days of
uptime in D1, finds outages by itself and reports them to the owner through Cowtail. Incidents and maintenance are
posted from its admin page or by the owner's agents, with no deployment.

It runs at [status.xenonbrowser.com](https://status.xenonbrowser.com).

## Run it

You need the Node version in [`.node-version`](.node-version) and the pnpm version in [`package.json`](package.json).

```sh
pnpm install --frozen-lockfile
git config core.hooksPath .githooks
pnpm dev
```

`pnpm dev` creates the local database, applies every migration and starts the Worker. Open the address it prints for the
status page. For the admin page, run `pnpm admin code` and open the link it prints to
[register a passkey](docs/access.md#register-a-passkey), then sign in at `http://localhost:8787/admin`. No other address
works, because a passkey belongs to one. `/mcp` takes the token `local-only`. A local run makes no checks by itself. Open
`/cdn-cgi/handler/scheduled?cron=*+*+*+*+*` to run them once. That checks the live services.

## How it works

- `src/services.ts` names the services and what is checked. Edit it to add, remove or pause one.
- `src/worker.ts` holds the routes and starts both scheduled jobs.
- `src/checks.ts` has the service [check itself](https://github.com/xenonbrowser/sync/blob/main/docs/deployment.md#service-health)
  with one call, because Convex bills each, and hands each call what the one before returned.
- `src/cron.ts` runs the checks each minute, stores daily totals, and opens or ends outages. A second job runs every
  15 minutes in an invocation of its own and opens an outage for a service without a recent result.
- `src/alerts.ts` sends each outage to Cowtail, and tries again every minute until Cowtail has it.
- `src/agent.ts` starts one of the owner's agents when an outage lasts three minutes.
- `src/model.ts` turns the stored rows into what the page shows. `src/html.ts` renders every page on the server.
- `src/incidents.ts` stores what the admin page and agents post, and refuses text that must not be public.
- `src/access.ts` decides who may open the admin page and what a token for `/mcp` allows. `src/webauthn.ts` checks what
  a passkey signed, and `scripts/admin.ts` creates and revokes codes and tokens. See [Access](docs/access.md).
- `src/mcp.ts` lets an agent read the status and post incidents.
- `public/` holds the stylesheet and the scripts. `pnpm install` copies the pinned `@xenonbrowser/design` there.

| Address | What it shows |
| --- | --- |
| `/` | Current status, 90 days of uptime, and incidents of the past 14 days |
| `/history` | Incidents and failed checks of the past 90 days |
| `/incidents/<id>` | One incident and its updates |
| `/status.json` | The same status for programs. `generatedAt` is the time of the latest check. |
| `/rss` | Incidents and failed checks as a feed |
| `/admin` | Posts, updates and deletes incidents, with a passkey |
| `/mcp` | The same for agents, as an MCP server, without deleting |

Public responses are cached for 30 seconds. An open status page fetches itself again every minute while it is visible, and
says its results are out of date only when they are over five minutes old. Cloudflare's free plan allows 10 ms of processing per invocation, so the
check job sends its queries in one batch. Keep new per-service queries in that batch.

## Settings

Each one is a Worker secret. Set one with `wrangler secret put <name>`.

| Name | Value |
| --- | --- |
| `HEALTH_KEY` | The `XENON_HEALTH_KEY` of the production service. Without it, as in a local run, the page only reads the service's latest results. |
| `MCP_TOKEN` | The older bearer token that agents share for `/mcp`. It reads the status and writes incidents, and nothing else. Without it, only [tokens of their own](docs/access.md#tokens-for-mcp) work. |
| `COWTAIL_URL` | Cowtail's base address, up to but not including `/api` |
| `COWTAIL_TOKEN` | The token of this page's Cowtail source. Without both Cowtail settings, no alert is sent. |
| `AGENT_URL` | The webhook that starts an agent, a [T3 Code scheduled task](https://github.com/pingdotgg/t3code/blob/main/docs/user/project-settings.md#webhook-automations). It holds a key of its own. |
| `AGENT_SECRET` | Signs each call as `X-Status-Signature: sha256=<hex HMAC>`. Without both agent settings, no agent is called. |

## Deploy

Cloudflare builds every commit on `main` and runs `pnpm run deploy`, which applies new migrations and then replaces the
Worker. A failed build leaves the running version in place. To go back, revert the commit, or run `wrangler rollback`
when the cause is not a migration.

A deployment by hand needs `CLOUDFLARE_ACCOUNT_ID` and a `CLOUDFLARE_API_TOKEN` with edit access to Workers scripts,
Workers routes and D1.

## Licence

GPL-3.0-only. See [LICENSE](LICENSE), and [NOTICE.md](NOTICE.md) for the MIT-licensed code this began from.
