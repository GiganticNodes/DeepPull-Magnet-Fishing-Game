import {
  CAST_RESULT,
  HOOKED_RESULT_FLAG,
  MAIN_PROGRESSION,
  cargoSku,
  cellZone,
  magnetSku,
  shopItemBySku,
  withinCableReach,
} from '@deeppull/game-data';
import { describe, expect, it } from 'vitest';

import {
  SHORE_CELLS,
  anchorForCast,
  gasMoney,
  isContainerCode,
  missingResults,
  cellForCast,
  purchaseCandidates,
  summarize,
  tallyResult,
  type ResultTally,
} from '../src/smoke-plan.ts';

describe('shore cells', () => {
  it('are the 80 Shore zone cells', () => {
    expect(SHORE_CELLS).toHaveLength(80);
    expect(SHORE_CELLS.every((cell) => cellZone(cell) === 0)).toBe(true);
    expect(SHORE_CELLS[0]).toBe(0);
  });

  it('are each cast from a shore cell the level 1 cable reaches them from (ADR 0016)', () => {
    for (const cell of SHORE_CELLS) {
      expect(withinCableReach(anchorForCast(cell), cell, 1)).toBe(true);
    }
  });
});

describe('cellForCast', () => {
  it('takes the shore cells in turn and starts over after the last', () => {
    expect(cellForCast(1)).toBe(SHORE_CELLS[0]);
    expect(cellForCast(2)).toBe(SHORE_CELLS[1]);
    expect(cellForCast(SHORE_CELLS.length + 1)).toBe(SHORE_CELLS[0]);
    expect(new Set(Array.from({ length: 200 }, (_, cast) => cellForCast(cast + 1))).size).toBe(
      SHORE_CELLS.length,
    );
  });

  it('refuses a cast number below 1', () => {
    expect(() => cellForCast(0)).toThrow(RangeError);
    expect(() => cellForCast(1.5)).toThrow(RangeError);
  });
});

describe('result tally', () => {
  it('counts results until every one has appeared', () => {
    let tally: ResultTally = new Map();
    expect(missingResults(tally)).toHaveLength(7);
    tally = tallyResult(tally, 1n);
    tally = tallyResult(tally, 1n);
    tally = tallyResult(tally, 6n);
    expect(tally.get(CAST_RESULT.caught)).toBe(2);
    expect(missingResults(tally)).toEqual([0, 2, 3, 4, 5]);
    for (const code of [0n, 2n, 3n, 4n, 5n]) tally = tallyResult(tally, code);
    expect(missingResults(tally)).toEqual([]);
  });

  it('leaves the given tally untouched', () => {
    const tally: ResultTally = new Map();
    tallyResult(tally, 0n);
    expect(tally.size).toBe(0);
  });

  it('counts a hooked result as its result', () => {
    const tally = tallyResult(new Map(), BigInt(CAST_RESULT.stuckHeavy + HOOKED_RESULT_FLAG));
    expect(tally.get(CAST_RESULT.stuckHeavy)).toBe(1);
    expect(tally.size).toBe(1);
  });

  it('refuses a value that is no result code', () => {
    expect(() => tallyResult(new Map(), 7n)).toThrow(RangeError);
    expect(() => tallyResult(new Map(), 15n)).toThrow(RangeError);
  });
});

describe('isContainerCode', () => {
  it('knows the container codes 49 to 57', () => {
    expect([48, 49, 57, 58].map(isContainerCode)).toEqual([false, true, true, false]);
  });
});

describe('purchaseCandidates', () => {
  it('puts what the balance covers first, in progression order', () => {
    const candidates = purchaseCandidates(200n);
    expect(candidates[0]).toBe(cargoSku(1, 2));
    expect(shopItemBySku(cargoSku(1, 2)).price).toBeLessThanOrEqual(200);
    expect(shopItemBySku(magnetSku(1, 2)).price).toBeGreaterThan(200);
    expect(candidates).toContain(magnetSku(1, 2));
    expect(new Set(candidates).size).toBe(candidates.length);
  });

  it('keeps the progression order when nothing is affordable', () => {
    expect(purchaseCandidates(0n).slice(0, MAIN_PROGRESSION.length)).toEqual(MAIN_PROGRESSION);
  });
});

describe('gasMoney', () => {
  it('pays for a number of transactions at one gas limit', () => {
    expect(gasMoney(10_000_000n, 2_000_000_000n, 4)).toBe(80_000_000_000_000_000n);
  });
});

describe('summarize', () => {
  it('gives the smallest, middle, and largest value', () => {
    expect(summarize([30, 10, 20])).toEqual({ count: 3, min: 10, median: 20, max: 30 });
    expect(summarize([4, 1, 3, 2])).toEqual({ count: 4, min: 1, median: 2.5, max: 4 });
    expect(summarize([])).toBeUndefined();
  });
});
