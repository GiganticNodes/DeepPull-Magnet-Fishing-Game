import { MIN_CAST_INTERVAL_SECONDS } from '@deeppull/game-data';
import { describe, expect, it } from 'vitest';

import { castBlocker, castReadyAt, lastCastOf, type Angler } from '../fishing-flow.ts';
import { waitForBlockTime, type BlockWaitIo } from './cast-interval.ts';

describe('the interval between casts (finding 6)', () => {
  it('is read from the game data, per magnet class', () => {
    MIN_CAST_INTERVAL_SECONDS.forEach((interval, index) => {
      const tool = (index + 1) as 1 | 2 | 3 | 4;
      expect(castReadyAt(1_000n, tool)).toBe(1_000 + interval);
    });
    expect(castReadyAt(0n, 1)).toBeUndefined();
  });

  it('counts from the newest cast seen: the profile, or a receipt it has not caught up with', () => {
    expect(lastCastOf(1_000n, undefined)).toBe(1_000n);
    expect(lastCastOf(1_000n, 1_012.7)).toBe(1_012n);
    // A read that already holds a newer cast wins.
    expect(lastCastOf(1_020n, 1_012)).toBe(1_020n);
  });

  it('holds a throw until the interval of the last mined cast has passed', () => {
    const [interval] = MIN_CAST_INTERVAL_SECONDS;
    const angler: Angler = {
      vehicleClass: 1,
      cableLevel: 3,
      magnetLevel: [1, 0, 0, 0],
      lastCastAt: lastCastOf(1_000n, 1_010),
    };
    const anchor = 0;
    const blocked = castBlocker(angler, anchor, 1, 1_010 + interval - 1, anchor);
    expect(blocked).toEqual({ kind: 'interval', readyAt: 1_010 + interval });
    expect(castBlocker(angler, anchor, 1, 1_010 + interval, anchor)).toBeUndefined();
  });
});

function chain(times: (number | Error)[]): BlockWaitIo & { slept: number } {
  let clock = 0;
  const reads = [...times];
  const io = {
    slept: 0,
    blockTime: () => {
      const next = reads.shift() ?? reads.at(-1) ?? 0;
      return next instanceof Error ? Promise.reject(next) : Promise.resolve(next);
    },
    sleep: (ms: number) => {
      clock += ms;
      io.slept += 1;
      return Promise.resolve();
    },
    now: () => clock,
  };
  return io;
}

describe('waitForBlockTime', () => {
  it('sends the first cast at once', async () => {
    const io = chain([]);
    await expect(waitForBlockTime(io, undefined)).resolves.toBe(true);
    expect(io.slept).toBe(0);
  });

  it('waits for a block past the interval, the one the gas estimate runs on', async () => {
    const io = chain([1_005, new Error('fetch failed'), 1_007, 1_008]);
    await expect(waitForBlockTime(io, 1_008, 1_000, 30_000)).resolves.toBe(true);
    expect(io.slept).toBe(3);
  });

  it('gives up after its limit and lets the chain say why', async () => {
    await expect(waitForBlockTime(chain([1_000]), 1_008, 1_000, 5_000)).resolves.toBe(false);
  });
});
