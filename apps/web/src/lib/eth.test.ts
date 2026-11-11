import { parseEther } from 'viem';
import { describe, expect, it } from 'vitest';

import { formatEth } from './eth.ts';

describe('formatEth', () => {
  it('shows at most four decimals, rounded down by default', () => {
    expect(formatEth(parseEther('0.05'))).toBe('0.05');
    expect(formatEth(parseEther('0.0503902'))).toBe('0.0503');
    expect(formatEth(parseEther('12'))).toBe('12');
    expect(formatEth(0n)).toBe('0');
  });

  it('rounds up an amount the player has to bring', () => {
    expect(formatEth(parseEther('0.0503902'), 'up')).toBe('0.0504');
    expect(formatEth(parseEther('0.05'), 'up')).toBe('0.05');
    expect(formatEth(1n, 'up')).toBe('0.0001');
  });

  it('shows a negative amount as zero', () => {
    expect(formatEth(-5n)).toBe('0');
  });
});
