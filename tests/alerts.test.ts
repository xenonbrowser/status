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
