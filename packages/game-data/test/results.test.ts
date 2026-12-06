import { describe, expect, it } from 'vitest';

import {
  CAST_RESULT,
  CAST_RESULTS,
  HOOKED_RESULT_FLAG,
  RESIDENT_HOOK_WEIGHT,
  WEIGHT_DENOMINATOR,
  clearsCell,
  decodeCastResult,
  encodeCastResult,
  isCastResult,
  isCastResultCode,
  isStuckResult,
  magnetCapacityGrams,
  strainBound,
} from '../src/index.ts';

describe('cast results', () => {
  it('numbers the seven results of PRD 8.4 from 0 to 6', () => {
    expect(CAST_RESULTS).toEqual([0, 1, 2, 3, 4, 5, 6]);
    expect(CAST_RESULT.empty).toBe(0);
    expect(CAST_RESULT.caught).toBe(1);
    expect(CAST_RESULT.hazard).toBe(2);
    expect(CAST_RESULT.cargoFull).toBe(3);
    expect(CAST_RESULT.stuckImmovable).toBe(6);
  });

  it('recognizes result codes and the stuck ones among them', () => {
    expect(isCastResult(6)).toBe(true);
    expect(isCastResult(7)).toBe(false);
    expect(isCastResult(-1)).toBe(false);
    expect(CAST_RESULTS.filter(isStuckResult)).toEqual([4, 5, 6]);
  });
});

describe('hooked result codes (ADR 0015)', () => {
  it('adds the hooked flag above every result, without overlapping a result', () => {
    expect(HOOKED_RESULT_FLAG).toBe(8);
    expect(Math.max(...CAST_RESULTS)).toBeLessThan(HOOKED_RESULT_FLAG);
    for (const result of CAST_RESULTS) {
      expect(decodeCastResult(result)).toEqual({ result, hooked: false });
      expect(decodeCastResult(encodeCastResult(result, true))).toEqual({ result, hooked: true });
    }
  });

  it('refuses a value that is no stored result code', () => {
    for (const value of [-1, 7, 15, 16, 1.5]) {
      expect(isCastResultCode(value)).toBe(false);
      expect(() => decodeCastResult(value)).toThrow(RangeError);
    }
    expect(isCastResultCode(14)).toBe(true);
  });

  it('never repeats the refused value in the error', () => {
    expect(() => decodeCastResult(9_999)).toThrow(/^The value is not a cast result code\.$/);
  });

  it('clears a cell only when the cast hooked its object and took it away', () => {
    const clearing = CAST_RESULTS.filter((result) => clearsCell({ result, hooked: true }));
    expect(clearing).toEqual([CAST_RESULT.empty, CAST_RESULT.caught, CAST_RESULT.hazard]);
    expect(CAST_RESULTS.some((result) => clearsCell({ result, hooked: false }))).toBe(false);
  });

  it('hooks the object lying in the cell half of the time', () => {
    expect(RESIDENT_HOOK_WEIGHT / WEIGHT_DENOMINATOR).toBe(0.5);
  });
});

describe('strainBound', () => {
  it('reads a 5 kg rope as PRD 8.4 describes it', () => {
    const rope = magnetCapacityGrams(1, 3);
    expect(rope).toBe(5_000);
    expect(strainBound(CAST_RESULT.stuckAlmost, rope)).toEqual({
      aboveGrams: 5_000,
      atMostGrams: 10_000,
    });
    expect(strainBound(CAST_RESULT.stuckHeavy, rope)).toEqual({
      aboveGrams: 10_000,
      atMostGrams: 40_000,
    });
    expect(strainBound(CAST_RESULT.stuckImmovable, rope)).toEqual({
      aboveGrams: 40_000,
      atMostGrams: undefined,
    });
  });

  it('gives ranges that meet without a gap', () => {
    const capacity = magnetCapacityGrams(2, 1);
    const almost = strainBound(CAST_RESULT.stuckAlmost, capacity);
    const heavy = strainBound(CAST_RESULT.stuckHeavy, capacity);
    const immovable = strainBound(CAST_RESULT.stuckImmovable, capacity);
    expect(almost.aboveGrams).toBe(capacity);
    expect(heavy.aboveGrams).toBe(almost.atMostGrams);
    expect(immovable.aboveGrams).toBe(heavy.atMostGrams);
  });
});
