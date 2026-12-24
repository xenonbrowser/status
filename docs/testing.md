# Testing

`pnpm check` runs lint, format, types and tests, the same as CI. [Suite selection](../.github/ci-suites.json) decides
what a change runs; preview it with `pnpm exec maudecode-ci suites --base origin/main --merge-base --explain`.

Tests drive the built Worker through its own routes and scheduled job, on a local database that the real migrations
created. They use [Wrangler's test server](https://developers.cloudflare.com/workers/testing/test-server/).

- **Network.** The Worker's requests pass through `globalThis.fetch` in the test process. Mock it, answer the addresses
  the test expects and throw for any other.
- **State.** `server.reset()` after each test gives the next one an empty database. Apply the migrations again before
  each test.
- **Time.** Run the job with `scheduled()`. Never wait for a real minute, and give a monitor `retry_count: 1` unless the
  test is about retries, because a retry waits two seconds.
- **Cached responses.** The pages' data is cached, so read a result that changes within a test from the feed.

The [shared rules](https://github.com/MaudeCode/.github/blob/main/CI.md#test-checks) and a 30-second limit per test are
enforced. Keep `.github/test-rules-baseline.json` empty.
