export interface Service {
  id: string;
  title: string;
  meta: string;
  /** Never published. */
  url: string;
  /** The service's component in the health results that `url` answers with. Without one, any 2xx answer is a pass. */
  field?: string;
  /** Another address the service needs, read every `ENTRY_MINUTES` and during an outage. Any 2xx answer is a pass. */
  entry?: string;
  /** A paused service is not checked and raises no alert. The page shows it as unknown. */
  paused?: boolean;
}

export const STATUS_URL = 'https://status.xenonbrowser.com';

/** Convex's address for reading one public query, which costs one function call. Its HTTP actions cost two. */
const HEALTH = 'https://sync.xenonbrowser.com/api/query';

/**
 * Every service the page shows, in order. The account website joins at launch: until then Vercel answers every visitor
 * there with its own sign-in.
 */
export const SERVICES: Service[] = [
  {
    id: 'sign-in',
    title: 'Sign-in',
    meta: 'Passkeys, email codes and account sessions',
    url: HEALTH,
    field: 'sign-in',
    // Sign-in has its own domain. Reading its methods costs one function call and no database read.
    entry: 'https://auth.xenonbrowser.com/api/xenon/v1/accounts/methods',
  },
  {
    id: 'sync',
    title: 'Synchronization',
    meta: 'Encrypted changes and live updates between devices',
    url: HEALTH,
    field: 'sync',
  },
  {
    id: 'storage',
    title: 'Storage',
    meta: 'Encrypted restore points, export and deletion',
    url: HEALTH,
    field: 'storage',
  },
  {
    id: 'email',
    title: 'Email delivery',
    meta: 'Sign-in codes for accounts that use email',
    url: HEALTH,
    field: 'email',
  },
];

export const CHECKED_SERVICES = SERVICES.filter((service) => !service.paused);

/** The `service_id` of an outage of the checks themselves. */
export const CHECKS = 'checks';

export const titleOf = (id: string) =>
  id === CHECKS ? 'Status checks' : (SERVICES.find((service) => service.id === id)?.title ?? id);

/** Minutes between checks while no outage is open. Convex bills each one as a function call. */
export const CHECK_MINUTES = 2;
export const ENTRY_MINUTES = 10;

/** A result older than this no longer counts: the service is unknown and the page is out of date. One missed check fits. */
export const STALE_AFTER = 5 * 60;
