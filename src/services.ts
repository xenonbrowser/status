export interface Service {
  id: string;
  title: string;
  meta: string;
  /** The service's component in the results of its checks of itself. */
  field?: string;
  /**
   * An address the service needs, never published. Any 2xx answer is a pass. With a `field` too, it is read only every
   * `URL_MINUTES` and during an outage.
   */
  url?: string;
  /** A paused service is not checked and raises no alert. The page shows it as unknown. */
  paused?: boolean;
}

export const STATUS_URL = 'https://status.xenonbrowser.com';

/**
 * Every service the page shows, in order. The account website joins at launch: until then Vercel answers every visitor
 * there with its own sign-in.
 */
export const SERVICES: Service[] = [
  {
    id: 'sign-in',
    title: 'Sign-in',
    meta: 'Passkeys, email codes and account sessions',
    field: 'sign-in',
    // Sign-in has its own domain. Reading its methods costs one function call and no database read.
    url: 'https://auth.xenonbrowser.com/api/xenon/v1/accounts/methods',
  },
  {
    id: 'sync',
    title: 'Synchronization',
    meta: 'Encrypted changes and live updates between devices',
    field: 'sync',
  },
  {
    id: 'storage',
    title: 'Storage',
    meta: 'Encrypted restore points, export and deletion',
    field: 'storage',
  },
  {
    id: 'email',
    title: 'Email delivery',
    meta: 'Sign-in codes for accounts that use email',
    field: 'email',
  },
];

export const CHECKED_SERVICES = SERVICES.filter((service) => !service.paused);

/** The `service_id` of an outage of the checks themselves. */
export const CHECKS = 'checks';

export const titleOf = (id: string) =>
  id === CHECKS ? 'Status checks' : (SERVICES.find((service) => service.id === id)?.title ?? id);

export const URL_MINUTES = 10;

/** A result older than this no longer counts: the service is unknown and the page is out of date. */
export const STALE_AFTER = 5 * 60;
