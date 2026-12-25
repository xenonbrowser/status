import { expect, test } from 'vitest';
import { useWorker } from './worker';

const worker = useWorker({ checks: false });

test('without the key, the page shows the latest results the service published', async () => {
  worker.down('sync');
  await worker.run(0);
  expect(worker.asked).toEqual([]);
  expect(JSON.parse(await worker.text('/status.json'))).toMatchObject({
    components: expect.arrayContaining([
      expect.objectContaining({ id: 'sync', status: 'outage' }),
      expect.objectContaining({ id: 'storage', status: 'operational' }),
    ]),
  });
});
