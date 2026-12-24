import type { Service } from './services';

export interface CheckResult {
  status: 'operational' | 'degraded' | 'outage' | 'unknown';
  /** What went wrong, for the admin page and Cowtail only. */
  detail: string | null;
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
 * counts. A service in `alreadyDown` needs no second try.
 */
export async function checkServices(services: Service[], alreadyDown: Set<string>): Promise<Map<string, CheckResult>> {
  const byUrl = Map.groupBy(services, (service) => service.url);
  const groups = await Promise.all(
    [...byUrl].map(async ([url, group]) => {
      const first = await checkUrl(url, group);
      if (!group.some(({ id }, i) => first[i].status === 'outage' && !alreadyDown.has(id))) return first;
      await new Promise((resolve) => setTimeout(resolve, RETRY_DELAY_MS));
      return checkUrl(url, group);
    }),
  );
  return new Map([...byUrl.values()].flatMap((group, g) => group.map(({ id }, i) => [id, groups[g][i]] as const)));
}

async function checkUrl(url: string, services: Service[]): Promise<CheckResult[]> {
  const all = (status: CheckResult['status'], detail: string | null) => services.map(() => ({ status, detail }));
  let response: Response;
  try {
    response = await fetch(url, {
      headers: { 'User-Agent': 'XenonStatus/1.0 (+https://github.com/xenonbrowser/status)' },
      // A redirect to a login page is not the service answering.
      redirect: 'manual',
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!response.ok || !services.some((service) => service.field)) {
      // An unread body holds its connection open.
      await response.body?.cancel();
      return response.ok ? all('operational', null) : all('outage', `HTTP ${response.status}`);
    }
  } catch (error) {
    return all('outage', String(error).slice(0, 200));
  }
  const body = await response.json<Record<string, unknown> | null>().catch(() => null);
  return services.map(({ field }) => {
    const value = field && body?.[field];
    const status = HEALTH_VALUES[String(value)] ?? 'unknown';
    return {
      status,
      detail: status === 'operational' ? null : `${field}: ${JSON.stringify(value)?.slice(0, 100) ?? 'missing'}`,
    };
  });
}
