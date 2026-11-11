import { describe, expect, it } from 'vitest';

import { apportion, fraction } from '../../src/index.ts';

const sum = (values: readonly number[]): number =>
  values.reduce((total, value) => total + value, 0);

describe('apportion', () => {
  it('keeps exact whole quotas', () => {
    expect(apportion([fraction(1, 4), fraction(3, 4)], 8, 1)).toEqual([2, 6]);
  });

  it('hands leftover slots to the largest remainders', () => {
    // Quotas 1.5, 3.3, 5.2: floors 1, 3, 5 leave one slot for the remainder 0.5.
    expect(apportion([fraction(15, 100), fraction(33, 100), fraction(52, 100)], 10, 1)).toEqual([
      2, 3, 5,
    ]);
  });

  it('breaks remainder ties in favor of the lower index', () => {
    expect(apportion([fraction(1, 3), fraction(1, 3), fraction(1, 3)], 10, 1)).toEqual([4, 3, 3]);
  });

  it('gives a weight below one slot a single slot and keeps the total', () => {
    const slots = apportion(
      [fraction(1, 1_000_000), fraction(499_999, 1_000_000), fraction(1, 2)],
      65_536,
      1,
    );
    expect(slots).toEqual([1, 32_767, 32_768]);
    expect(sum(slots)).toBe(65_536);
  });

  it('keeps the total when several weights fall below one slot', () => {
    const tiny = fraction(1, 10_000_000);
    const slots = apportion([tiny, fraction(1, 3), tiny, fraction(2, 3), tiny], 65_536, 1);
    expect([slots[0], slots[2], slots[4]]).toEqual([1, 1, 1]);
    expect(sum(slots)).toBe(65_536);
  });

  it('normalizes weights that do not sum to one', () => {
    expect(apportion([fraction(2, 1), fraction(6, 1)], 8, 0)).toEqual([2, 6]);
  });

  it('accepts fractions with different denominators', () => {
    expect(apportion([fraction(1, 2), fraction(1, 3), fraction(1, 6)], 12, 1)).toEqual([6, 4, 2]);
  });

  it('rejects a zero weight', () => {
    expect(() => apportion([fraction(0, 1), fraction(1, 1)], 8, 1)).toThrow(RangeError);
  });

  it('rejects a total below the minimum demand', () => {
    expect(() => apportion([fraction(1, 2), fraction(1, 2)], 1, 1)).toThrow(RangeError);
  });

  it('rejects a fraction with a zero or negative denominator', () => {
    expect(() => fraction(1, 0)).toThrow(RangeError);
    expect(() => fraction(1, -2)).toThrow(RangeError);
  });
});
