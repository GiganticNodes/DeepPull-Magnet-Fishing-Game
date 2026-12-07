import { describe, expect, it } from 'vitest';

import { coinsGained } from './use-coin-ticks.ts';

describe('coin ticks of the HUD balance', () => {
  it('counts only what the balance gained between two shown values', () => {
    expect(coinsGained(100n, 340n)).toBe(240);
    // A purchase, the first read, and a value still decrypting pour nothing.
    expect(coinsGained(340n, 100n)).toBe(0);
    expect(coinsGained(undefined, 100n)).toBe(0);
    expect(coinsGained(100n, undefined)).toBe(0);
    expect(coinsGained(100n, 100n)).toBe(0);
  });
});
