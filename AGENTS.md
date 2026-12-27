# Agent instructions

Before editing anything, read and apply the
[working agreement](https://github.com/MaudeCode/.github/blob/main/REPOSITORIES.md#working-agreement). This file adds
only what is local to this repository. A change to a shared rule goes to that page, not here.

**Tracker.** Kanvil project `XSTAT`. Scopes:
- `page`: the public pages, feeds, admin page and `/mcp` (`src/html.ts`,
  `src/model.ts`, `src/incidents.ts`, `src/access.ts`, `src/mcp.ts`, `public/`)
- `monitor`: checks, outages, alerts and stored results (`src/services.ts`, `src/checks.ts`, `src/cron.ts`,
  `src/alerts.ts`, `src/agent.ts`, `migrations/`)
- `tooling`: CI, Wrangler configuration, tests setup and documentation

**Public data.** A public response never contains a service's address, a raw error, an alert setting or a key.
`src/model.ts` builds every public response and never reads the `detail` columns.

**Access.** Only `scripts/admin.ts`, run by the owner, creates a registration code or a token. No route does, and the
database holds only their hashes. Every tool in `src/mcp.ts` names its scope. [docs/access.md](docs/access.md) covers
the rest.

**Database.** Every schema change is a new numbered file in `migrations/`. Never edit one that is on `main`.

**Pages.** Every page is complete without JavaScript, except that a passkey needs it, and loads nothing from another
origin, which its Content-Security-Policy enforces. Colors, type and controls come from the pinned
`@xenonbrowser/design`; use its `data-xn-*` controls and `--xn-*` tokens, and never copy a color or font. Pin a
published release's full commit.

**Validation.** `pnpm install --frozen-lockfile`, then `pnpm check`. `git config core.hooksPath .githooks` turns on the
pre-push hook. [docs/testing.md](docs/testing.md) covers the tests.
