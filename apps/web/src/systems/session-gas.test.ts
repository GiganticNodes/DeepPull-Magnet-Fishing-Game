import { parseEther, parseGwei } from 'viem';
import { describe, expect, it } from 'vitest';

import { describeGas, isGasLow, movesLeft } from './session-gas.ts';

describe('movesLeft', () => {
  it('divides the balance by the cost of a cast and rounds down', () => {
    // A cast at 1 gwei costs 0.009 ETH.
    expect(movesLeft(parseEther('0.05'), parseGwei('1'))).toBe(5);
    expect(movesLeft(parseEther('0.0089'), parseGwei('1'))).toBe(0);
    expect(movesLeft(parseEther('0.05'), parseGwei('0.1'))).toBe(55);
  });

  it('caps the count where it stops mattering', () => {
    expect(movesLeft(parseEther('1'), parseGwei('0.001'))).toBe(100);
    expect(movesLeft(parseEther('1'), 0n)).toBe(100);
  });
});

describe('gas warnings', () => {
  it('warns below five casts', () => {
    expect(isGasLow(4)).toBe(true);
    expect(isGasLow(5)).toBe(false);
  });

  it('describes the gas in casts', () => {
    expect(describeGas(0)).toBe('Out of gas');
    expect(describeGas(1)).toBe('Gas for about 1 cast');
    expect(describeGas(12)).toBe('Gas for about 12 casts');
    expect(describeGas(100)).toBe('Gas for plenty of casts');
  });
});
