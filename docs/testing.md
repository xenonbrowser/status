# Testing

`pnpm check` runs lint, format, types and tests, the same as CI. [Suite selection](../.github/ci-suites.json) decides
what a change runs; preview it with `pnpm exec maudecode-ci suites --base origin/main --merge-base --explain`.

Most tests drive the built Worker through its own routes and scheduled jobs, on a local database that the real
migrations created. They use [Wrangler's test server](https://developers.cloudflare.com/workers/testing/test-server/)
through `useWorker()` in [`tests/worker.ts`](../tests/worker.ts). `tests/states.test.ts` renders each state of the page
from [`tests/fixtures.ts`](../tests/fixtures.ts).

- **Network.** The Worker's requests pass through `globalThis.fetch` in the test process. `useWorker()` answers for
  the services, Cowtail and the agent's webhook, and throws for any other address.
- **State.** Each test starts on an empty database.
- **Time.** `run(minute)` runs a scheduled job as if that many minutes had passed. Never wait for a real minute. A new
  failure is checked again after two seconds, so split tests with many failures across files, which run side by side.
- **Access.** `worker.signIn()` registers a synthetic passkey from [`tests/passkey.ts`](../tests/passkey.ts) and returns
  its session. `worker.admin()` runs a command of `pnpm admin`, and `worker.age(minutes)` makes every code, session and
  token older. The limit on tries counts by address and outlasts a test, so each test has an address of its own.
- **Cached responses.** Public pages are cached for 30 seconds. Finish the checks before the first request for a page. A
  change in the admin page clears the cache.

Check a page change by eye at the viewports of `@xenonbrowser/design/check`, in light and dark and at 200% text.

The [shared rules](https://github.com/MaudeCode/.github/blob/main/CI.md#test-checks) and a 30-second limit per test are
enforced. Keep `.github/test-rules-baseline.json` empty.
