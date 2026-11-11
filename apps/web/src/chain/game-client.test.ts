import { describe, expect, it } from 'vitest';

import { TRANSACTION_GAS_CAP, gasLimitFor } from './game-client.ts';

describe('gasLimitFor', () => {
  it('adds a quarter to the estimate', () => {
    expect(gasLimitFor(400_000n)).toBe(500_000n);
    expect(gasLimitFor(8_000_000n)).toBe(10_000_000n);
  });

  it('never asks for more than a transaction may use', () => {
    expect(TRANSACTION_GAS_CAP).toBe(16_777_216n);
    expect(gasLimitFor(14_000_000n)).toBe(TRANSACTION_GAS_CAP);
    expect(gasLimitFor(20_000_000n)).toBe(TRANSACTION_GAS_CAP);
  });
});
