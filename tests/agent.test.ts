import { expect, test } from 'vitest';
import { useWorker } from './worker';

const worker = useWorker();
const services = () => worker.calls.map((call) => call.services);
const runTo = async (from: number, to: number) => {
  for (let minute = from; minute <= to; minute += 1) await worker.run(minute);
};

test('services that stay down for three minutes start one agent', async () => {
  worker.health = { 'sign-in': 'up', sync: 'down', storage: 'down', email: 'up' };
  await runTo(0, 2);
  expect(services()).toEqual([]);
  await runTo(3, 5);
  expect(services()).toEqual([['Synchronization', 'Storage']]);
});

test('an outage that ends within three minutes starts nobody', async () => {
  worker.down('sync');
  await runTo(0, 2);
  worker.up();
  await runTo(3, 4);
  expect(services()).toEqual([]);
});

test('a service that fails again soon starts a second agent only after the pause', async () => {
  worker.down('sync');
  await runTo(0, 3);
  worker.up();
  await worker.run(4);
  worker.down('sync');
  await runTo(5, 8);
  await worker.run(32);
  expect(services()).toHaveLength(1);
  await worker.run(34);
  expect(services()).toHaveLength(2);
  expect(worker.calls[1].id).not.toBe(worker.calls[0].id);
});

test('a call that is not accepted is repeated while the outage lasts', async () => {
  worker.agentUp = false;
  worker.down('sync');
  await runTo(0, 4);
  worker.agentUp = true;
  await runTo(5, 6);
  expect(services()).toEqual([['Synchronization']]);
});

test('checks that stop start an agent', async () => {
  await worker.run(0);
  await worker.run(15, '*/15 * * * *');
  await worker.run(30, '*/15 * * * *');
  expect(services()).toEqual([['Status checks']]);
});
