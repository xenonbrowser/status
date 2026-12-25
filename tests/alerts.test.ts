import { expect, test } from 'vitest';
import { useWorker } from './worker';

const STALE_CHECK = '*/15 * * * *';
const worker = useWorker();
const items = () => worker.items.map(({ title, urgency, open }) => ({ title, urgency, open }));

test('an outage opens one urgent item, and recovery resolves that item', async () => {
  await worker.run(0);
  expect(items()).toEqual([]);

  worker.down('sync');
  await worker.run(1);
  await worker.run(2);
  expect(items()).toEqual([{ title: 'Synchronization is down', urgency: 'now', open: true }]);

  worker.up();
  await worker.run(3);
  await worker.run(4);
  expect(items()).toEqual([{ title: 'Synchronization is down', urgency: 'now', open: false }]);
  expect(worker.recoveries).toBe(1);
});

const all = ['Sign-in', 'Synchronization', 'Storage', 'Email delivery'];
test.each([
  ['the service stopped checking itself', all, { checking: false }],
  ['the checks fail', all, { health: 'error' }],
  ['the service refuses its own token', ['Sign-in'], { broken: 'sign-in' }],
  ['File Storage breaks the check', ['Storage'], { broken: 'storage' }],
  ["sign-in's own address fails", ['Sign-in'], { entry: 503 }],
])('an outage opens when %s, and lasts until that ends', async (_, services, failure) => {
  const reported = (open: boolean) =>
    expect.arrayContaining(services.map((name) => ({ title: `${name} is down`, urgency: 'now', open })));
  Object.assign(worker, failure);
  // Sign-in's own address is read once in these 10 minutes, then every minute.
  for (let minute = 0; minute < 10; minute += 1) await worker.run(minute);
  expect(items()).toHaveLength(services.length);
  expect(items()).toEqual(reported(true));

  Object.assign(worker, { checking: true, entry: 200, broken: null });
  worker.up();
  await worker.run(10);
  expect(items()).toHaveLength(services.length);
  expect(items()).toEqual(reported(false));
});

test('a degraded service can wait until later today', async () => {
  worker.health = { 'sign-in': 'up', sync: 'up', storage: 'degraded', email: 'up' };
  await worker.run(0);
  expect(items()).toEqual([{ title: 'Storage is degraded', urgency: 'today', open: true }]);
});

test('a service without a recent result alerts until it has one', async () => {
  worker.health = { 'sign-in': 'up', sync: 'up', storage: 'up' };
  await worker.run(0);
  await worker.run(15);
  await worker.run(15, STALE_CHECK);
  expect(items()).toEqual([{ title: 'Email delivery has no recent check result', urgency: 'today', open: true }]);

  worker.up();
  await worker.run(16);
  expect(items()).toMatchObject([{ open: false }]);
});

test('checks that stop raise one urgent item for all services', async () => {
  await worker.run(0);
  await worker.run(15, STALE_CHECK);
  expect(items()).toEqual([{ title: 'Status checks have stopped', urgency: 'now', open: true }]);

  await worker.run(16);
  expect(items()).toMatchObject([{ open: false }]);
});
