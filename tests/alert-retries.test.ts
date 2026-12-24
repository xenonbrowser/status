import { expect, test } from 'vitest';
import { useWorker } from './worker';

const worker = useWorker();
const items = () => worker.items.map(({ title, urgency, open }) => ({ title, urgency, open }));

test('a refused alert is sent again on a later minute', async () => {
  worker.down('sync');
  worker.cowtail = 'refuse';
  await worker.run(0);
  expect(items()).toEqual([]);

  worker.cowtail = 'up';
  await worker.run(1);
  expect(items()).toEqual([{ title: 'Synchronization is down', urgency: 'now', open: true }]);
});

test('an alert whose answer was lost is repeated without a second item', async () => {
  worker.down('sync');
  worker.cowtail = 'lose';
  await worker.run(0);
  worker.cowtail = 'up';
  await worker.run(1);
  expect(items()).toHaveLength(1);

  worker.up();
  await worker.run(2);
  expect(items()).toEqual([{ title: 'Synchronization is down', urgency: 'now', open: false }]);
});

test('an outage that ends while its alert goes unanswered leaves no open item', async () => {
  worker.down('sync');
  worker.cowtail = 'hang';
  await worker.run(0);
  expect(items()).toMatchObject([{ open: true }]);

  worker.up();
  worker.cowtail = 'up';
  await worker.run(1);
  expect(items()).toMatchObject([{ open: false }]);
});

test('an outage that ends before Cowtail could be reached creates no item', async () => {
  worker.down('sync');
  worker.cowtail = 'refuse';
  await worker.run(0);
  expect(worker.refused).toBe(1);

  worker.up();
  worker.cowtail = 'up';
  await worker.run(1);
  expect(items()).toEqual([]);
});

test('a recovery that was refused is sent again, and an item the owner closed settles it', async () => {
  worker.down('sync');
  await worker.run(0);
  worker.up();
  worker.cowtail = 'refuse';
  await worker.run(1);
  expect(items()).toMatchObject([{ open: true }]);

  worker.items[0].open = false;
  worker.cowtail = 'up';
  await worker.run(2);
  await worker.run(3);
  expect(worker.recoveries).toBe(1);
});
