# Agent instructions

Before editing anything, read and apply the
[working agreement](https://github.com/MaudeCode/.github/blob/main/REPOSITORIES.md#working-agreement). This file adds
only what is local to this repository. A change to a shared rule goes to that page, not here.

**Tracker.** Kanvil project `XSTAT`. Scopes:
- `page`: the public pages, feeds and admin page (`src/html/`, `src/api/`)
- `monitor`: checks, outages, alerts and stored results (`src/checks.ts`, `src/cron.ts`, `src/health.ts`,
  `src/alerts.ts`, `src/db.ts`, `migrations/`)
- `tooling`: CI, Wrangler configuration, tests setup and documentation

**Public data.** A public response never contains a monitor's address, a raw error, an alert address or a key.

**Database.** Every schema change is a new numbered file in `migrations/`. Never edit one that is on `main`.

**Page scripts.** `src/html/` returns pages as template literals, so the outer string consumes a backslash written in an
inline script. Write `[.]` or `\\.`, never `\.`.

**Validation.** `pnpm install --frozen-lockfile`, then `pnpm check`. `git config core.hooksPath .githooks` turns on the
pre-push hook. [docs/testing.md](docs/testing.md) covers the tests.
