import type { Draft } from './incidents';
import {
  formatDate,
  formatTime,
  HISTORY_DAYS,
  IMPACTS,
  STATES,
  uptime,
  type DayCounts,
  type Incident,
  type Outage,
  type Overall,
  type Status,
  type View,
} from './model';
import { SERVICES, STALE_AFTER, STATUS_URL, titleOf } from './services';

const STATUS_LABEL: Record<Status, { label: string; tone: string; icon: string }> = {
  operational: { label: 'Operational', tone: 'success', icon: 'check' },
  degraded: { label: 'Degraded', tone: 'warning', icon: 'alert' },
  outage: { label: 'Outage', tone: 'error', icon: 'x' },
  maintenance: { label: 'Maintenance', tone: 'info', icon: 'wrench' },
  unknown: { label: 'Unknown', tone: 'info', icon: 'help' },
};

const OVERALL: Record<Overall, { headline: string; status: Status }> = {
  healthy: { headline: 'All systems operational', status: 'operational' },
  recovered: { headline: 'Services have recovered', status: 'operational' },
  maintenance: { headline: 'Maintenance in progress', status: 'maintenance' },
  degraded: { headline: 'Some services are degraded', status: 'degraded' },
  partial: { headline: 'Some services are unavailable', status: 'degraded' },
  outage: { headline: 'Xenon Sync is unavailable', status: 'outage' },
  unknown: { headline: 'Some services could not be checked', status: 'unknown' },
};

const STALE_HEADLINE = 'Status out of date';

// Lucide icon paths (ISC), drawn inline so the page loads nothing for them.
const ICONS: Record<string, string> = {
  fingerprint:
    '<path d="M12 10a2 2 0 0 0-2 2c0 1.02-.1 2.51-.26 4"/><path d="M14 13.12c0 2.38 0 6.38-1 8.88"/><path d="M17.29 21.02c.12-.6.43-2.3.5-3.02"/><path d="M2 12a10 10 0 0 1 18-6"/><path d="M2 16h.01"/><path d="M21.8 16c.2-2 .131-5.354 0-6"/><path d="M5 19.5C5.5 18 6 15 6 12a6 6 0 0 1 .34-2"/><path d="M8.65 22c.21-.66.45-1.32.57-2"/><path d="M9 6.8a6 6 0 0 1 9 5.2v2"/>',
  key: '<path d="M2.586 17.414A2 2 0 0 0 2 18.828V21a1 1 0 0 0 1 1h3a1 1 0 0 0 1-1v-1a1 1 0 0 1 1-1h1a1 1 0 0 0 1-1v-1a1 1 0 0 1 1-1h.172a2 2 0 0 0 1.414-.586l.814-.814a6.5 6.5 0 1 0-4-4z"/><circle cx="16.5" cy="7.5" r=".5" fill="currentColor"/>',
  check: '<circle cx="12" cy="12" r="10"/><path d="m9 12 2 2 4-4"/>',
  alert:
    '<path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3"/><path d="M12 9v4"/><path d="M12 17h.01"/>',
  x: '<circle cx="12" cy="12" r="10"/><path d="m15 9-6 6"/><path d="m9 9 6 6"/>',
  help: '<circle cx="12" cy="12" r="10"/><path d="M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3"/><path d="M12 17h.01"/>',
  wrench:
    '<path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z"/>',
  clock: '<circle cx="12" cy="12" r="10"/><path d="M12 6v6l4 2"/>',
  history: '<path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/><path d="M12 7v5l4 2"/>',
  refresh:
    '<path d="M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8"/><path d="M21 3v5h-5"/><path d="M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16"/><path d="M8 16H3v5"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2"/><path d="M12 20v2"/><path d="m4.93 4.93 1.41 1.41"/><path d="m17.66 17.66 1.41 1.41"/><path d="M2 12h2"/><path d="M20 12h2"/><path d="m6.34 17.66-1.41 1.41"/><path d="m19.07 4.93-1.41 1.41"/>',
  moon: '<path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z"/>',
  plus: '<path d="M5 12h14"/><path d="M12 5v14"/>',
  trash:
    '<path d="M3 6h18"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6"/><path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/><path d="M10 11v6"/><path d="M14 11v6"/>',
  back: '<path d="m12 19-7-7 7-7"/><path d="M19 12H5"/>',
  signout: '<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><path d="m16 17 5-5-5-5"/><path d="M21 12H9"/>',
};

const icon = (name: string, className = 'xn-status-icon') =>
  `<svg class="${className}" data-icon="${name}" aria-hidden="true" focusable="false" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${ICONS[name]}</svg>`;

/** An icon for the lamp, which takes the place of the icon's own circle. */
const lampIcon = (name: string, className: string) =>
  icon(name, className).replace(/viewBox="0 0 24 24"(.*?)<circle[^>]*>/, 'viewBox="5 5 14 14"$1');

export const escape = (text: string) =>
  text.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

const time = (seconds: number) =>
  `<time datetime="${new Date(seconds * 1000).toISOString()}">${formatTime(seconds)}</time>`;

const badge = (status: Status, label = STATUS_LABEL[status].label) =>
  `<span data-xn-badge data-xn-tone="${STATUS_LABEL[status].tone}">${icon(STATUS_LABEL[status].icon)}${label}</span>`;

const names = (ids: string[]) => ids.map(titleOf).join(', ');

/** The attributes of an icon button or icon link. `end` is for the last one before the page's edge. */
const iconAttributes = (label: string, { end = false, tone = 'ghost' } = {}) =>
  `data-xn-button="icon" data-xn-tone="${tone}" aria-label="${label}" data-xn-tooltip="${label}" data-xn-tooltip-placement="bottom"${end ? ' data-xn-tooltip-align="end"' : ''}`;

const section = (id: string, title: string, body: string, action = '') => `
        <section data-xn-section aria-labelledby="${id}">
          <div data-xn-section-header><h2 id="${id}" class="xn-status-heading xn-status-subtitle">${title}</h2>${action}</div>
          ${body}
        </section>`;

const list = (rows: string[], empty: string) =>
  rows.length ? `<ul data-xn-list>${rows.join('')}</ul>` : `<p class="xn-status-empty">${empty}</p>`;

// --- uptime ----------------------------------------------------------------

type DayKind = 'outage' | 'degraded' | 'maintenance' | 'operational' | 'none';
const DAY_LABEL: Record<Exclude<DayKind, 'operational'>, string> = {
  outage: 'with failed checks',
  degraded: 'degraded',
  maintenance: 'with maintenance',
  none: 'without results',
};
// Height carries the same meaning as colour: the taller the bar, the worse the day.
const DAY_HEIGHT: Record<DayKind, number> = { none: 20, operational: 20, maintenance: 26, degraded: 26, outage: 32 };

const dayKind = (day?: DayCounts): DayKind =>
  !day ? 'none' : day.outage ? 'outage' : day.degraded ? 'degraded' : day.maintenance ? 'maintenance' : 'operational';

const percent = (share: number | null) =>
  // Rounded down, so only a perfect record reads 100%.
  share === null ? 'No results yet' : `${share === 1 ? '100' : (Math.floor(share * 10000) / 100).toFixed(2)}% uptime`;

function uptimeBar({ days }: View['services'][number], now: number) {
  const byDay = new Map(days.map((day) => [day.day, day]));
  const today = now - (now % 86400);
  const counts: Partial<Record<DayKind, number>> = {};
  const plain = { none: '', operational: '' };
  let marked = '';
  for (let i = 0; i < HISTORY_DAYS; i++) {
    const start = today - (HISTORY_DAYS - 1 - i) * 86400;
    const day = byDay.get(start);
    const kind = dayKind(day);
    counts[kind] = (counts[kind] ?? 0) + 1;
    const height = DAY_HEIGHT[kind];
    const d = `M${i * 4} ${32 - height}h3v${height}h-3z`;
    if (kind === 'none' || kind === 'operational') plain[kind] += d;
    else
      marked += `<path data-status="${kind}" d="${d}"><title>${formatDate(start)}: ${kind === 'maintenance' ? 'maintenance' : percent(uptime([day!]))}</title></path>`;
  }
  const label = Object.entries(DAY_LABEL)
    .flatMap(([kind, text]) => (counts[kind as DayKind] ? [`${counts[kind as DayKind]} ${text}`] : []))
    .join(', ');
  return `<svg class="xn-status-uptime" role="img" aria-label="Past ${HISTORY_DAYS} days: ${percent(uptime(days))}${label ? `. Days: ${label}` : ''}" viewBox="0 0 ${HISTORY_DAYS * 4 - 1} 32" preserveAspectRatio="none"><path data-status="none" d="${plain.none}"/><path data-status="operational" d="${plain.operational}"/>${marked}</svg>`;
}

// --- rows ------------------------------------------------------------------

const serviceRow = (service: View['services'][number], now: number) => `
            <li data-xn-row class="xn-status-service">
              <div class="xn-status-service-name">
                <h3 data-xn-row-title class="xn-status-heading">${service.title}</h3>
                <span data-xn-row-meta>${service.meta}</span>
              </div>
              ${uptimeBar(service, now)}
              <div class="xn-status-service-now">
                <span class="xn-status-word" data-status="${service.status}">${icon(STATUS_LABEL[service.status].icon)}${STATUS_LABEL[service.status].label}</span>
                <span data-xn-row-meta aria-hidden="true">${percent(uptime(service.days))}</span>
              </div>
            </li>`;

const incidentBadge = (incident: Incident) =>
  incident.resolvedAt === null ? badge(incident.impact) : badge('operational', 'Resolved');

const incidentUpdates = (incident: Incident) => `
                <ol class="xn-status-updates" aria-label="Updates, newest first">${incident.updates
                  .map(
                    (update) => `
                  <li class="xn-status-update">
                    <p class="xn-status-update-head"><strong>${STATES[update.state]}</strong>${time(update.at)}</p>
                    <p>${escape(update.message)}</p>
                  </li>`,
                  )
                  .join('')}
                </ol>`;

const incidentRow = (
  incident: Incident,
  { href = `/incidents/${incident.id}`, meta = '', below = '' }: { href?: string; meta?: string; below?: string },
) => `
            <li data-xn-row>
              <div data-xn-row-main>
                <h3 data-xn-row-title class="xn-status-heading"><a data-xn-link href="${href}">${escape(incident.title)}</a></h3>
                <span data-xn-row-meta>Affects ${names(incident.components)}</span>${meta && `<span data-xn-row-meta>${meta}</span>`}
              </div>
              ${incidentBadge(incident)}${below && `<div class="xn-status-wide">${below}</div>`}
            </li>`;

const period = (from: number, to: number | null) => `${time(from)} to ${to === null ? 'now' : time(to)}`;
const startOf = (incident: Incident) => incident.updates.at(-1)!.at;

const outageRow = (outage: Outage) => `
            <li data-xn-row>
              <div data-xn-row-main>
                <h3 data-xn-row-title class="xn-status-heading">${names(outage.services)}</h3>
                <span data-xn-row-meta>${period(outage.startedAt, outage.endedAt)}</span>
              </div>
              ${badge(outage.status)}
            </li>`;

// --- pages -----------------------------------------------------------------

function shell({
  title,
  actions,
  main,
  body = '',
  script = '',
}: {
  title?: string;
  actions: string;
  main: string;
  body?: string;
  script?: string;
}): string {
  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <meta name="description" content="Current status of the managed Xenon Sync service." />
    <title>${title ? `${title} · ` : ''}Xenon Sync Status</title>
    <link rel="icon" type="image/svg+xml" href="/vendor/xenon-design/assets/sync-icon.svg" />
    <link rel="alternate" type="application/rss+xml" title="Xenon Sync Status" href="/rss" />
    <link rel="stylesheet" href="/vendor/xenon-design/styles/index.css" />
    <link rel="stylesheet" href="/status.css" />
    <script src="/status.js"></script>${script && `\n    <script src="${script}" defer></script>`}
  </head>
  <body data-xn-surface="marketing" data-xn-burst="subpage" class="xn-status-body"${body}>
    <a data-xn-skip-link href="#status-main">Skip to main content</a>

    <div data-xn-container>
      <header data-xn-header class="xn-status-header">
        <a data-xn-brand href="/">
          <span aria-hidden="true" class="xn-status-brand-badge"><img src="/vendor/xenon-design/assets/sync-symbol.svg" alt="" width="24" height="24" /></span>
          <span data-xn-font="display">Xenon Sync Status</span>
        </a>
        <div data-xn-actions>
          ${actions}
          <button type="button" id="status-theme" hidden ${iconAttributes('Switch to light theme', { end: true })}>${icon('sun', 'xn-status-icon xn-status-icon-sun')}${icon('moon', 'xn-status-icon xn-status-icon-moon')}</button>
        </div>
      </header>
    </div>

    <main id="status-main" class="xn-status-main">
      <div data-xn-container class="xn-status-content">${main}
      </div>
    </main>

    <footer data-xn-footer class="xn-status-footer">
      <div data-xn-container>
        <div data-xn-footer-meta class="xn-status-footer-meta">
          <span>Copyright © 2026 Xenon Sync contributors. Licensed under GPLv3.</span>
          <nav aria-label="Legal notices" data-xn-actions>
            <a data-xn-link="muted" href="https://github.com/xenonbrowser/sync/blob/main/PRIVACY.md">Privacy</a>
            <a data-xn-link="muted" href="https://github.com/xenonbrowser/status/blob/main/LICENSE">License</a>
            <a data-xn-link="muted" href="https://github.com/xenonbrowser/status">Source</a>
            <a data-xn-link="muted" href="/vendor/xenon-design/NOTICE.md">Design notices</a>
          </nav>
        </div>
      </div>
    </footer>
  </body>
</html>
`;
}

const link = (href: string, label: string, name: string) =>
  `<a href="${href}" ${iconAttributes(label)}>${icon(name)}</a>`;
const heading = (title: string) => `
        <h1 class="xn-status-heading xn-status-title">${title}</h1>`;
const toStatus = link('/', 'Current status', 'back');
const toHistory = link('/history', 'History', 'history');

export function homePage(view: View): string {
  const { stale } = view;
  const state = OVERALL[view.overall];
  const [open, past] = [true, false].map((wanted) =>
    view.recentIncidents
      .filter((incident) => (incident.resolvedAt === null) === wanted)
      .map((incident) => incidentRow(incident, { below: incidentUpdates(incident) })),
  );
  return shell({
    // A link rather than a button, so it works without JavaScript.
    actions: `${link('/', 'Refresh', 'refresh')}${toHistory}`,
    body: ` data-expires-at="${((view.checkedAt ?? 0) + STALE_AFTER) * 1000}"`,
    // The hero holds the look of an outdated page too, which the script switches to in a tab that cannot reach the server.
    main: `
        <div class="xn-status-hero" id="status-hero" data-status="${stale ? 'stale' : state.status}">
          <span class="xn-status-lamp">${stale ? '' : lampIcon(STATUS_LABEL[state.status].icon, 'xn-status-lamp-now')}${lampIcon('clock', 'xn-status-lamp-stale')}</span>
          <div class="xn-status-hero-text">
            <h1 data-xn-heading="hero" id="status-headline" class="xn-status-hero-title" data-stale-text="${STALE_HEADLINE}">${stale ? STALE_HEADLINE : state.headline}</h1>
            <p class="xn-status-checked">${view.checkedAt ? `Checked ${time(view.checkedAt)}` : 'Not checked yet'}</p>
            <p class="xn-status-stale" role="status" id="status-stale"${stale ? '' : ' hidden'}>These results are over ${STALE_AFTER / 60} minutes old.</p>
          </div>
        </div>
${open.length ? section('status-open', 'Happening now', list(open, '')) : ''}
${section(
  'status-services',
  'Services',
  `${list(
    view.services.map((service) => serviceRow(service, view.now)),
    '',
  )}
          <p class="xn-status-axis" aria-hidden="true"><span>${HISTORY_DAYS} days ago</span><span>Today</span></p>`,
)}
${section('status-incidents', 'Past incidents', list(past, 'None in the past 14 days.'))}`,
  });
}

export function historyPage(view: View): string {
  return shell({
    title: 'History',
    actions: toStatus,
    main: `${heading(`Past ${HISTORY_DAYS} days`)}
${section(
  'status-incidents',
  'Incidents',
  list(
    view.incidents.map((incident) => incidentRow(incident, { meta: period(startOf(incident), incident.resolvedAt) })),
    'No incidents.',
  ),
)}
${section('status-outages', 'Failed checks', list(view.outages.map(outageRow), 'No failed checks.'))}`,
  });
}

export function incidentPage(incident: Incident): string {
  return shell({
    title: escape(incident.title),
    actions: `${toStatus}${toHistory}`,
    main: `
        <div class="xn-status-incident">
          ${incidentBadge(incident)}${heading(escape(incident.title))}
          <p class="xn-status-checked">Affects ${names(incident.components)}</p>${incidentUpdates(incident)}
        </div>`,
  });
}

export const notFoundPage = () => shell({ title: 'Not found', actions: toStatus, main: heading('Page not found') });

export function rss(view: View): string {
  const items = [
    ...view.incidents.map((incident) => ({
      at: startOf(incident),
      title: incident.resolvedAt === null ? incident.title : `Resolved: ${incident.title}`,
      text: incident.updates.map((u) => `${STATES[u.state]} (${formatTime(u.at)}): ${u.message}`).join('\n'),
      path: `/incidents/${incident.id}`,
      guid: incident.id,
    })),
    ...view.outages.map(({ services, status, startedAt, endedAt }) => ({
      at: startedAt,
      title: `${IMPACTS[status]}: ${names(services)}`,
      text: `${formatTime(startedAt)} to ${endedAt === null ? 'now' : formatTime(endedAt)}`,
      path: '/history',
      guid: `${status}-${startedAt}-${services[0]}`,
    })),
  ]
    .sort((a, b) => b.at - a.at)
    .slice(0, 30);
  return `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0">
  <channel>
    <title>Xenon Sync Status</title>
    <link>${STATUS_URL}</link>
    <description>Incidents and failed checks</description>${items
      .map(
        (item) => `
    <item>
      <title>${escape(item.title)}</title>
      <description>${escape(item.text)}</description>
      <pubDate>${new Date(item.at * 1000).toUTCString()}</pubDate>
      <guid isPermaLink="false">${item.guid}</guid>
      <link>${STATUS_URL}${item.path}</link>
    </item>`,
      )
      .join('')}
  </channel>
</rss>
`;
}

// --- admin -----------------------------------------------------------------

const formError = (error: string | null) =>
  error ? `<p data-xn-status data-xn-tone="error" role="alert" id="form-error">${escape(error)}</p>` : '';

/** The one form that needs the script, because only a script can ask the browser for a passkey. */
const passkeyPage = (title: string, actions: string, path: string, label: string, fields = '', after = '') =>
  shell({
    title: 'Admin',
    actions: `${toStatus}${actions}`,
    script: '/admin.js',
    main: `${heading(title)}
        <noscript><p class="xn-status-empty">Passkeys need JavaScript.</p></noscript>
        <form method="post" action="${path}" data-xn-form class="xn-status-form" id="passkey-form">
          <p data-xn-status data-xn-tone="error" role="alert" id="form-error" hidden></p>${fields}
          <div data-xn-form-actions><button type="submit" ${iconAttributes(label, { tone: 'primary' })}>${icon('fingerprint')}</button></div>
        </form>${after}`,
  });

/** `resume` is a form that needs the passkey first. The script sends it once the passkey is accepted. */
export const signInPage = (resume?: { path: string; form: Map<string, string[]> }) =>
  passkeyPage(
    'Status admin',
    link('/admin/register', 'Register a passkey', 'key'),
    '/admin/session',
    'Sign in with a passkey',
    '',
    resume &&
      `
        <form method="post" action="${escape(resume.path)}" id="resume-form" hidden>${[...resume.form]
          .flatMap(([name, values]) =>
            values.map((value) => `<input type="hidden" name="${escape(name)}" value="${escape(value)}" />`),
          )
          .join('')}</form>`,
  );

export const registerPage = () =>
  passkeyPage(
    'Register a passkey',
    '',
    '/admin/register',
    'Register this passkey',
    `
          <div data-xn-field>
            <label data-xn-label for="code">One-time code</label>
            <input data-xn-input id="code" name="code" autocomplete="one-time-code" autocapitalize="none" spellcheck="false" required aria-describedby="form-error" />
          </div>`,
  );

export interface ServiceDetail {
  id: string;
  detail: string | null;
}

export function adminPage(view: View, details: ServiceDetail[]): string {
  const detailOf = new Map(details.map((row) => [row.id, row.detail]));
  return shell({
    title: 'Admin',
    actions: `${toStatus}${link('/admin/incidents/new', 'Post incident', 'plus')}
          <form method="post" action="/admin/session/end"><button type="submit" ${iconAttributes('Sign out')}>${icon('signout')}</button></form>`,
    main: `${heading('Status admin')}
${section(
  'admin-incidents',
  'Incidents',
  list(
    view.incidents.map((incident) =>
      incidentRow(incident, {
        meta: `${STATES[incident.updates[0].state]} · ${time(incident.updates[0].at)}`,
        href: `/admin/incidents/${incident.id}`,
      }),
    ),
    'No incidents.',
  ),
)}
${section(
  'admin-services',
  'Services',
  list(
    view.services.map(
      ({ id, title, url, status, checkedAt, paused }) => `
            <li data-xn-row>
              <div data-xn-row-main>
                <h3 data-xn-row-title class="xn-status-heading">${title}</h3>
                ${url ? `<span data-xn-row-meta="ltr">${escape(url)}</span>` : ''}
                <span data-xn-row-meta>${paused ? 'Paused' : checkedAt ? time(checkedAt) : 'No result yet'}</span>
                ${detailOf.get(id) ? `<span data-xn-row-meta="ltr">${escape(detailOf.get(id)!)}</span>` : ''}
              </div>
              ${badge(status)}
            </li>`,
    ),
    '',
  ),
)}`,
  });
}

const options = (entries: Record<string, string>, selected: string) =>
  Object.entries(entries)
    .map(([value, label]) => `<option value="${value}"${value === selected ? ' selected' : ''}>${label}</option>`)
    .join('');

/** The form for a new incident, or for an update when `incident` is given. */
export function incidentFormPage(draft: Draft, error: string | null, incident?: Incident): string {
  const action = `/admin/incidents${incident ? `/${incident.id}` : ''}`;
  const described = error ? ' aria-describedby="form-error"' : '';
  return shell({
    title: incident ? 'Update incident' : 'Post incident',
    actions: `${link('/admin', 'Back to admin', 'back')}${
      incident
        ? `<button type="button" command="show-modal" commandfor="delete-incident" ${iconAttributes('Delete incident', { tone: 'danger' })}>${icon('trash')}</button>`
        : ''
    }`,
    main: `${heading(incident ? 'Update incident' : 'Post incident')}
        <form method="post" action="${action}" data-xn-form class="xn-status-form">
          ${formError(error)}
          <div data-xn-field>
            <label data-xn-label for="title">Title</label>
            <input data-xn-input id="title" name="title" maxlength="120" required value="${escape(draft.title)}"${described} />
          </div>
          <div data-xn-field-row>
            <div data-xn-field>
              <label data-xn-label for="impact">Impact</label>
              <select data-xn-select id="impact" name="impact">${options(IMPACTS, draft.impact)}</select>
            </div>
            <div data-xn-field>
              <label data-xn-label for="state">State</label>
              <select data-xn-select id="state" name="state">${options(STATES, draft.state)}</select>
            </div>
          </div>
          <fieldset data-xn-field>
            <legend data-xn-label>Services</legend>
            ${SERVICES.map(
              ({ id, title }) =>
                `<label data-xn-check><input type="checkbox" name="components" value="${id}"${draft.components.includes(id) ? ' checked' : ''} />${title}</label>`,
            ).join('\n            ')}
          </fieldset>
          <div data-xn-field>
            <label data-xn-label for="message">Message</label>
            <textarea data-xn-textarea id="message" name="message" rows="4" maxlength="500" required${described}>${escape(draft.message)}</textarea>
          </div>
          <div data-xn-form-actions><button type="submit" data-xn-button="primary">${incident ? 'Post update' : 'Post incident'}</button></div>
        </form>${
          incident
            ? `${section('incident-updates', 'Updates', incidentUpdates(incident))}
        <dialog data-xn-dialog id="delete-incident" aria-labelledby="delete-title">
          <form method="post" action="${action}/delete" class="xn-status-dialog-form">
            <div data-xn-dialog-header><h2 data-xn-dialog-title id="delete-title">Delete incident?</h2></div>
            <div data-xn-dialog-body><p class="xn-status-heading">“${escape(incident.title)}” disappears from the page, the history and the feed.</p></div>
            <div data-xn-dialog-actions>
              <button type="button" command="close" commandfor="delete-incident" data-xn-button="secondary">Cancel</button>
              <button type="submit" data-xn-button="danger">Delete</button>
            </div>
          </form>
        </dialog>`
            : ''
        }`,
  });
}

export const draftOf = (incident: Incident): Draft => ({
  title: incident.title,
  impact: incident.impact,
  components: incident.components,
  state: incident.updates[0].state,
  message: '',
});
