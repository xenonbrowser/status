import type { Service } from './services';

export interface CheckResult {
  status: 'operational' | 'degraded' | 'outage' | 'unknown';
  /** What went wrong, for the admin page and Cowtail only. */
  detail: string | null;
}

/** What the service left behind for its next check to find, and a token that check has to accept. */
export interface HealthRun {
  token: string | null;
  left: unknown;
}

/** One of the service's own checks. Its result counts until `until`, in milliseconds. */
interface HealthRow {
  component?: unknown;
  state?: unknown;
  until?: unknown;
}

const TIMEOUT_MS = 10_000;
const RETRY_DELAY_MS = 2000;
const HEALTH_VALUES: Record<string, CheckResult['status']> = {
  up: 'operational',
  degraded: 'degraded',
  down: 'outage',
};
/** Convex's address for calling one public function, which costs one function call. */
const CHECK = 'https://sync.xenonbrowser.com/api/mutation';
/** The latest results, for anyone. */
const RESULTS = 'https://auth.xenonbrowser.com/health';

/**
 * Checks every service. A new failure is tried once more before it counts. A service in `alreadyDown` needs no second
 * try. `urls` also reads the address of a service that has a `field`. Returns what the next check needs as `run`.
 */
export async function checkServices(
  services: Service[],
  alreadyDown: Set<string>,
  urls: boolean,
  key: string | undefined,
  run: HealthRun | null,
): Promise<{ results: Map<string, CheckResult>; run: HealthRun | null }> {
  const read = async () => {
    const health = await checkHealth(key, run);
    run = health.run;
    return Promise.all(
      services.map(async ({ field, url }) => {
        const result = field ? health.resultOf(field) : null;
        if (!url || (result && !(urls && result.status === 'operational')))
          return result ?? { status: 'unknown' as const, detail: null };
        const failure = failureOf(await request(url));
        return { status: failure ? ('outage' as const) : ('operational' as const), detail: failure };
      }),
    );
  };
  let results = await read();
  if (services.some(({ id }, i) => results[i].status === 'outage' && !alreadyDown.has(id))) {
    await new Promise((resolve) => setTimeout(resolve, RETRY_DELAY_MS));
    results = await read();
  }
  return { results: new Map(services.map(({ id }, i) => [id, results[i]])), run };
}

interface Answer {
  /** 0 without an answer. */
  status: number;
  body: { status?: unknown; value?: unknown } | null;
  error?: string;
}

async function request(url: string, init?: { method: string; headers: Record<string, string>; body: string }) {
  try {
    const response = await fetch(url, {
      ...init,
      headers: { 'User-Agent': 'XenonStatus/1.0 (+https://github.com/xenonbrowser/status)', ...init?.headers },
      // A redirect to a login page is not the service answering.
      redirect: 'manual',
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    // Always read, because an unread body holds its connection open.
    return { status: response.status, body: await response.json().catch(() => null) } as Answer;
  } catch (error) {
    return { status: 0, body: null, error: String(error).slice(0, 200) } as Answer;
  }
}

const failureOf = ({ status, error }: Answer) => error ?? (status >= 200 && status < 300 ? null : `HTTP ${status}`);

/** Has the service check itself, or only reads its latest results without a key, as in a local run. */
async function checkHealth(key: string | undefined, before: HealthRun | null) {
  const { answer, value, run } = key ? await callCheck(key, before) : await readResults();
  const failure = failureOf(answer) ?? (answer.body?.status === 'error' ? 'the health check failed' : null);
  const resultOf = (field: string): CheckResult => {
    if (failure) return { status: 'outage', detail: failure };
    if (key && !value) return { status: 'unknown', detail: 'the service refused the key' };
    const row = value?.find((row) => row?.component === field);
    // The service stopped checking this part.
    if (row && Number(row.until) < Date.now()) return { status: 'outage', detail: `${field}: out of date` };
    const status = HEALTH_VALUES[String(row?.state)] ?? 'unknown';
    const state = JSON.stringify(row?.state)?.slice(0, 100) ?? 'missing';
    return { status, detail: status === 'operational' ? null : `${field}: ${state}` };
  };
  // Without an answer, the service may have replaced what was left behind. The next check then starts afresh.
  return { resultOf, run };
}

interface Health {
  answer: Answer;
  value?: (HealthRow | null)[];
  run: HealthRun | null;
}

async function readResults(): Promise<Health> {
  const answer = await request(RESULTS);
  const value = Object.entries(answer.body ?? {}).map(([component, state]) => ({ component, state }));
  return { answer, value, run: null };
}

async function callCheck(key: string, before: HealthRun | null): Promise<Health> {
  const call = (args: { before?: unknown; down?: 'sign-in' | 'storage' }, token?: string | null) =>
    request(CHECK, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(token && { Authorization: `Bearer ${token}` }) },
      body: JSON.stringify({ path: 'health:tick', args: { key, ...args }, format: 'json' }),
    });
  // Convex answers 200 to a call that failed, and undoes the call.
  const failed = () => answer.body?.status === 'error';
  let answer = await call({ before: before?.left }, before?.token);
  // The service does not accept the token it gave out, so no call with it gets through.
  if (answer.status === 401 && before) answer = await call({ before: before.left, down: 'sign-in' });
  // What the check before left behind can be what fails, or else File Storage. The other parts still get checked.
  if (failed() && before) answer = await call({});
  if (failed()) answer = await call({ down: 'storage' });
  const { health, ...run } = (answer.body?.value ?? {}) as Partial<HealthRun> & { health?: unknown };
  if (!Array.isArray(health)) return { answer, run: null };
  return { answer, value: health, run: { token: run.token ?? null, left: run.left } };
}
