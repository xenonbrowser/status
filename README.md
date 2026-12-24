# Xenon Status

The public status page for Xenon services. A Cloudflare Worker checks each service every minute, keeps 90 days of
history in D1, opens and closes outages by itself, and sends an alert for both. Incidents and maintenance are posted
from its admin page, with no deployment.

The page is not live yet.

## Run it

You need the Node version in [`.node-version`](.node-version) and the pnpm version in [`package.json`](package.json).

```sh
pnpm install --frozen-lockfile
git config core.hooksPath .githooks
pnpm dev
```

`pnpm dev` creates the local database, applies every migration and starts the Worker. Open the address it prints for the
admin page and sign in with the key `local-only`. A local run makes no checks by itself. Open
`/cdn-cgi/handler/scheduled?cron=*+*+*+*+*` to run them once.

## How it works

- `src/worker.ts` holds the routes and starts both scheduled jobs.
- `src/cron.ts` runs the checks each minute, records them, and opens or closes outages.
- `src/health.ts` runs every 15 minutes in an invocation of its own and alerts when the checks have stopped.
- `src/db.ts` holds every database query. `migrations/` holds the schema.
- `src/html/` renders the public pages and the admin page.

Cloudflare's free plan allows 10 ms of processing per invocation, so the check job batches its queries. Keep new
per-service queries in those batches.

## Licence

GPL-3.0-only. See [LICENSE](LICENSE), and [NOTICE.md](NOTICE.md) for the MIT-licensed code this began from.
