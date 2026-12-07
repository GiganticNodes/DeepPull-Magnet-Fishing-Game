import { describe, expect, it } from 'vitest';

import {
  DEFAULT_VALIDATION_INPUTS,
  assertGameDataValid,
  validateGameData,
  type DirectItem,
  type ValidationInputs,
} from '../src/index.ts';

const base = DEFAULT_VALIDATION_INPUTS;

/** A copy of the shipped inputs with one direct item replaced. */
function withItem(code: number, change: Partial<DirectItem>): ValidationInputs {
  return {
    ...base,
    items: base.items.map((item) => (item.code === code ? { ...item, ...change } : item)),
  };
}

/** True when at least one problem mentions every fragment. */
function mentions(problems: readonly string[], ...fragments: string[]): boolean {
  return problems.some((problem) => fragments.every((fragment) => problem.includes(fragment)));
}

describe('validateGameData', () => {
  it('accepts the shipped data', () => {
    expect(validateGameData()).toEqual([]);
  });

  it('rejects a zone category row that does not sum to 256', () => {
    const [shore, mid, deep] = base.zoneCategoryWeights;
    const problems = validateGameData({
      ...base,
      zoneCategoryWeights: [{ ...shore, empty: 51 }, mid, deep],
    });
    expect(mentions(problems, 'category weights', 'Shore', '255')).toBe(true);
  });

  it('rejects a zone tier row that does not sum to 256', () => {
    const [shore, mid, deep] = base.zoneTierWeights;
    const problems = validateGameData({
      ...base,
      zoneTierWeights: [shore, mid, [56, 84, 66, 34, 12, 5]],
    });
    expect(deep).toEqual([56, 84, 66, 34, 12, 4]);
    expect(mentions(problems, 'tier weights', 'Deep', '257')).toBe(true);
  });

  it('rejects a lake class row that does not sum to 256', () => {
    const [pond, , river, quarry] = base.lakeClassWeights;
    const problems = validateGameData({
      ...base,
      lakeClassWeights: [pond, [144, 111, 0, 0], river, quarry],
    });
    expect(mentions(problems, 'class weights', 'Forest Lake', '255')).toBe(true);
  });

  it('rejects container tier weights that do not sum to 256', () => {
    const problems = validateGameData({
      ...base,
      containers: base.containers.map((container) =>
        container.code === 49 ? { ...container, tierWeights: [64, 112, 56, 20, 4, 1] } : container,
      ),
    });
    expect(mentions(problems, 'Tin Coin Box', '257')).toBe(true);
  });

  it('rejects a class weight at a lake that does not allow the class', () => {
    const [pond, , river, quarry] = base.lakeClassWeights;
    const problems = validateGameData({
      ...base,
      lakeClassWeights: [pond, [144, 100, 12, 0], river, quarry],
    });
    expect(mentions(problems, 'Forest Lake', 'class 3', 'not allowed')).toBe(true);
  });

  it('rejects an item that no allowed tool lifts at magnet level 3', () => {
    const problems = validateGameData(withItem(47, { grams: 100_001 }));
    expect(mentions(problems, 'Fort Cannon', 'Village Pond')).toBe(true);
  });

  it('reports an unliftable item once per lake, not once per zone', () => {
    const problems = validateGameData(withItem(47, { grams: 100_001 }));
    expect(problems.filter((problem) => problem.includes('Fort Cannon'))).toHaveLength(1);
  });

  it('rejects a weight that overflows the 24 bit grams field', () => {
    const problems = validateGameData(withItem(48, { grams: 2 ** 24 }));
    expect(mentions(problems, 'Steam Tractor', 'grams')).toBe(true);
  });

  it('rejects a duplicate code', () => {
    const copy = base.items.find((item) => item.code === 12);
    expect(copy).toBeDefined();
    const problems = validateGameData({
      ...base,
      items: copy === undefined ? base.items : [...base.items, { ...copy, name: 'Second Knife' }],
    });
    expect(mentions(problems, 'code 12', 'Pocket Knife', 'Second Knife')).toBe(true);
  });

  it('rejects a code outside the range of its kind', () => {
    const problems = validateGameData({
      ...base,
      hazards: base.hazards.map((hazard) =>
        hazard.code === 61 ? { ...hazard, code: 62 } : hazard,
      ),
    });
    expect(mentions(problems, 'Aerial Bomb', '62', '58 to 61')).toBe(true);
  });

  it('rejects a Rare item whose code is below 34', () => {
    const problems = validateGameData(withItem(33, { tier: 3 }));
    expect(mentions(problems, 'Mine Engine', '34 to 48')).toBe(true);
  });

  it('rejects a trip whose fuel cost is not a whole number', () => {
    const [pond, forest, river, quarry] = base.lakes;
    const problems = validateGameData({
      ...base,
      lakes: [{ ...pond, distanceMeters: 850 }, forest, river, quarry],
    });
    expect(mentions(problems, 'fuel', 'Village Pond', 'Pickup')).toBe(true);
  });

  it('rejects a cable level that does not reach further than the level below', () => {
    const problems = validateGameData({ ...base, cableReachCells: [3, 3, 16] });
    expect(mentions(problems, 'Cable level 2', 'not more than the level below')).toBe(true);
  });

  it('rejects a cable level that reaches nothing past its own shore cell', () => {
    const problems = validateGameData({ ...base, cableReachCells: [0, 5, 16] });
    expect(mentions(problems, 'Cable level 1', 'whole number')).toBe(true);
  });

  it('rejects a level 3 cable that misses part of the lake from some shore cell', () => {
    const problems = validateGameData({ ...base, cableReachCells: [3, 5, 15] });
    expect(mentions(problems, 'Cable level 3 must reach the whole lake')).toBe(true);
  });

  it('reports every problem at once', () => {
    const [pond, , river, quarry] = base.lakeClassWeights;
    const problems = validateGameData({
      ...withItem(48, { grams: 2 ** 24 }),
      lakeClassWeights: [pond, [144, 111, 0, 0], river, quarry],
    });
    expect(mentions(problems, 'Steam Tractor')).toBe(true);
    expect(mentions(problems, 'Forest Lake')).toBe(true);
  });
});

describe('assertGameDataValid', () => {
  it('does not throw for the shipped data', () => {
    expect(() => {
      assertGameDataValid();
    }).not.toThrow();
  });

  it('throws one error that lists the problems', () => {
    expect(() => {
      assertGameDataValid(withItem(47, { grams: 100_001 }));
    }).toThrow(/Fort Cannon/);
  });
});
