import { expect, test } from 'vitest';
import { homePage } from '../src/html';
import { toView } from '../src/model';
import { NOW, STATES } from './fixtures';

test.each([
  ['healthy', 'All systems operational', 'Operational', 'check'],
  ['degraded', 'Some services are degraded', 'Degraded', 'alert'],
  ['outage', 'Xenon Sync is unavailable', 'Outage', 'x'],
  ['unknown', 'Some services could not be checked', 'Unknown', 'help'],
  ['stale', 'Status out of date', 'Unknown', 'clock'],
  ['recovered', 'Services have recovered', 'Resolved', 'check'],
  ['maintenance', 'Maintenance in progress', 'Maintenance', 'wrench'],
] as const)('the %s state reads as words and an icon, not only as a color', (name, headline, label, icon) => {
  const html = homePage(toView(STATES[name], NOW));
  // The lamp's first icon is the one shown. Its second is the clock a tab without a connection switches to.
  const [, lamp, title] = html.match(/xn-status-lamp">[\s\S]*?data-icon="([^"]+)"[\s\S]*?<h1[^>]*>([^<]*)<\/h1>/)!;
  expect(lamp).toBe(icon);
  expect(title).toBe(headline);
  expect(html).toMatch(new RegExp(`data-icon="[^"]+"[^>]*>.*</svg>${label}</span>`));
  expect(/id="status-stale" hidden/.test(html)).toBe(name !== 'stale');
});

test('an open incident comes before the services, a resolved one after', () => {
  const html = homePage(toView(STATES.degraded, NOW));
  const [open, services, resolved] = ['Delayed synchronization', '>Services<', 'Slow sign-in codes'].map((text) =>
    html.indexOf(text),
  );
  expect(open).toBeGreaterThan(0);
  expect(services).toBeGreaterThan(open);
  expect(resolved).toBeGreaterThan(services);
});
