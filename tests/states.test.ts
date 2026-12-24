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
  const title = html.match(/<h1[\s\S]*?<\/h1>/)![0];
  expect(title).toContain(`data-icon="${icon}"`);
  expect(title.replace(/<[^>]*>/g, '').trim()).toBe(headline);
  expect(html).toMatch(new RegExp(`data-icon="[^"]+"[^>]*>.*</svg>${label}</span>`));
  expect(/id="status-stale" hidden/.test(html)).toBe(name !== 'stale');
});
