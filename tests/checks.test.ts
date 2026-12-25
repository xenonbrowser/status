import { expect, test } from 'vitest';
import { useWorker } from './worker';

const worker = useWorker();

test('each check gets what the one before returned, unless that is too old', async () => {
  for (const minute of [0, 1, 31]) await worker.run(minute);
  expect(worker.asked).toEqual([{ token: null }, { token: 'Bearer token-1', before: { content: 1 } }, { token: null }]);
});

test('a check whose reply was lost is no outage', async () => {
  await worker.run(0);
  worker.broken = 'reply';
  await worker.run(1);
  expect(worker.asked.at(-1)).toEqual({ token: null });
  expect(worker.items).toEqual([]);
});
