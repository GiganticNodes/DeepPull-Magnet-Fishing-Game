import { describe, expect, it } from 'vitest';

import { mapWithLimit } from './map-limit.ts';

describe('mapWithLimit', () => {
  it('keeps the order of the items whatever order the reads finish in', async () => {
    const delays = [30, 5, 20, 1];
    const results = await mapWithLimit(
      delays,
      2,
      (delay, index) =>
        new Promise<number>((resolve) => {
          setTimeout(() => {
            resolve(index * 10);
          }, delay);
        }),
    );
    expect(results).toEqual([0, 10, 20, 30]);
  });

  it('never runs more reads at once than the limit', async () => {
    let running = 0;
    let most = 0;
    await mapWithLimit(
      Array.from({ length: 12 }, (_, index) => index),
      3,
      async () => {
        running += 1;
        most = Math.max(most, running);
        await new Promise((resolve) => setTimeout(resolve, 1));
        running -= 1;
      },
    );
    expect(most).toBe(3);
  });

  it('gives nothing for no items and refuses a limit below one', async () => {
    expect(await mapWithLimit([], 4, () => Promise.resolve(1))).toEqual([]);
    await expect(mapWithLimit([1], 0, () => Promise.resolve(1))).rejects.toThrow(RangeError);
  });

  it('fails with the first failed read', async () => {
    await expect(
      mapWithLimit([1, 2, 3], 2, (item) =>
        item === 2 ? Promise.reject(new Error('rpc down')) : Promise.resolve(item),
      ),
    ).rejects.toThrow('rpc down');
  });
});
