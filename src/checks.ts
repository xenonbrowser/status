import type { Service } from './services';

export interface CheckResult {
  status: 'operational' | 'degraded' | 'outage' | 'unknown';
  /** What went wrong, for the admin page and Cowtail only. */
  detail: string | null;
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

/**
 * Checks every service. Services that share an address share one request. A new failure is tried once more before it
 * counts. A service in `alreadyDown` needs no second try. `entries` also reads each service's `entry`.
 */
export async function checkServices(
  services: Service[],
  alreadyDown: Set<string>,
  entries: boolean,
): Promise<Map<string, CheckResult>> {
  const byUrl = Map.groupBy(services, (service) => service.url);
  const groups = await Promise.all(
    [...byUrl].map(async ([url, group]) => {
      const read = async () => {
        const results = await checkUrl(url, group);
        return Promise.all(
          group.map(async (service, i) => {
            if (!entries || !service.entry || results[i].status !== 'operational') return results[i];
            return (await checkUrl(service.entry, [{ ...service, field: undefined }]))[0];
          }),
        );
      };
      const first = await read();
      if (!group.some(({ id }, i) => first[i].status === 'outage' && !alreadyDown.has(id))) return first;
      await new Promise((resolve) => setTimeout(resolve, RETRY_DELAY_MS));
      return read();
    }),
  );
  return new Map([...byUrl.values()].flatMap((group, g) => group.map(({ id }, i) => [id, groups[g][i]] as const)));
}

async function checkUrl(url: string, services: Service[]): Promise<CheckResult[]> {
  const all = (status: CheckResult['status'], detail: string | null) => services.map(() => ({ status, detail }));
  const health = services.some((service) => service.field);
  let response: Response;
  try {
    response = await fetch(url, {
      headers: {
        'User-Agent': 'XenonStatus/1.0 (+https://github.com/xenonbrowser/status)',
        ...(health && { 'Content-Type': 'application/json' }),
      },
      ...(health && { method: 'POST', body: JSON.stringify({ path: 'health:status', args: {}, format: 'json' }) }),
      // A redirect to a login page is not the service answering.
      redirect: 'manual',
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!response.ok || !health) {
      // An unread body holds its connection open.
      await response.body?.cancel();
      return response.ok ? all('operational', null) : all('outage', `HTTP ${response.status}`);
    }
  } catch (error) {
    return all('outage', String(error).slice(0, 200));
  }
  const body = await response.json<{ status?: unknown; value?: unknown } | null>().catch(() => null);
  // Convex answers 200 to a query that failed.
  if (body?.status === 'error') return all('outage', 'the health query failed');
  const rows = Array.isArray(body?.value) ? (body.value as (HealthRow | null)[]) : [];
  return services.map(({ field }) => {
    const row = rows.find((row) => row?.component === field);
    // The service stopped checking itself.
    if (row && Number(row.until) < Date.now()) return { status: 'outage', detail: `${field}: out of date` };
    const status = HEALTH_VALUES[String(row?.state)] ?? 'unknown';
    return {
      status,
      detail: status === 'operational' ? null : `${field}: ${JSON.stringify(row?.state)?.slice(0, 100) ?? 'missing'}`,
    };
  });
}
