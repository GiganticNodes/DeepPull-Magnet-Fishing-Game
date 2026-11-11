import { describe, expect, it } from 'vitest';

import { isLakeId, isLevel, isLocationId, isToolClass } from '../src/index.ts';

describe('id guards', () => {
  it('accept the tool classes 1 to 4', () => {
    expect([0, 1, 2, 3, 4, 5].filter(isToolClass)).toEqual([1, 2, 3, 4]);
  });

  it('accept the lakes 1 to 4, and Town as a location only', () => {
    expect([0, 1, 2, 3, 4, 5].filter(isLakeId)).toEqual([1, 2, 3, 4]);
    expect([0, 1, 2, 3, 4, 5].filter(isLocationId)).toEqual([0, 1, 2, 3, 4]);
  });

  it('accept the upgrade levels 1 to 3', () => {
    expect([0, 1, 2, 3, 4].filter(isLevel)).toEqual([1, 2, 3]);
  });

  it('refuse numbers that are not whole', () => {
    expect(isToolClass(1.5)).toBe(false);
    expect(isLocationId(Number.NaN)).toBe(false);
  });
});
