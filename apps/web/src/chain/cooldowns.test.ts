import { describe, expect, it } from 'vitest';

import { cooldownWindowBlocks, lastCastTimes } from './cooldowns.ts';

describe('lastCastTimes', () => {
  it('keeps the newest cast of every cell, whatever the order of the events', () => {
    const times = lastCastTimes([
      { cell: 3, at: 1_000 },
      { cell: 7, at: 1_200 },
      { cell: 3, at: 1_400 },
      { cell: 7, at: 1_100 },
    ]);
    expect([...times.entries()]).toEqual([
      [3, 1_400],
      [7, 1_200],
    ]);
  });

  it('is empty when nobody cast', () => {
    expect(lastCastTimes([]).size).toBe(0);
  });
});

describe('cooldownWindowBlocks', () => {
  it('covers the 15 minute cooldown on Sepolia and on a local node', () => {
    expect(cooldownWindowBlocks(12)).toBe(80);
    expect(cooldownWindowBlocks(1)).toBe(905);
  });
});
