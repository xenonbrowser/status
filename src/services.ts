export interface Service {
  id: string;
  title: string;
  meta: string;
  /** Never published. */
  url: string;
  /** The service's own field in the JSON that `url` answers with. Without one, any 2xx answer is a pass. */
  field?: string;
  /** A paused service is not checked and raises no alert. The page shows it as unknown. */
  paused?: boolean;
}

export const STATUS_URL = 'https://status.xenonbrowser.com';

const HEALTH = 'https://auth.xenonbrowser.com/health';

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

/** Minutes between checks while no outage is open. Each one costs the managed service two billed function calls. */
export const CHECK_MINUTES = 5;

/** A result older than this no longer counts: the service is unknown and the page is out of date. One missed check fits. */
export const STALE_AFTER = 12 * 60;
