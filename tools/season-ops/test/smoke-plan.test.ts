import {
  CAST_RESULT,
  CELL_COOLDOWN_SECONDS,
  MAIN_PROGRESSION,
  cargoSku,
  cellZone,
  magnetSku,
  shopItemBySku,
} from '@deeppull/game-data';
import { describe, expect, it } from 'vitest';

import {
  SHORE_CELLS,
  gasMoney,
  isContainerCode,
  missingResults,
  pickCell,
  purchaseCandidates,
  summarize,
  tallyResult,
  type ResultTally,
} from '../src/smoke-plan.ts';

describe('shore cells', () => {
  it('are the 80 cells the level 1 cable reaches', () => {
    expect(SHORE_CELLS).toHaveLength(80);
    expect(SHORE_CELLS.every((cell) => cellZone(cell) === 0)).toBe(true);
    expect(SHORE_CELLS[0]).toBe(0);
  });
});

describe('pickCell', () => {
  const now = 10_000;

  it('takes the first cell that is ready', () => {
    expect(
      pickCell(
        [
          { cell: 0, generated: true, lastCastAt: now - 10 },
          { cell: 1, generated: false, lastCastAt: 0 },
          { cell: 2, generated: false, lastCastAt: 0 },
        ],
        now,
      ),
    ).toEqual({ cell: 1, readyAt: 0 });
  });

  it('takes a cell whose cooldown is over', () => {
    expect(
      pickCell([{ cell: 5, generated: true, lastCastAt: now - CELL_COOLDOWN_SECONDS }], now),
    ).toEqual({ cell: 5, readyAt: now });
  });

  it('waits for the cell that is ready first when every cell is cooling down', () => {
    expect(
      pickCell(
        [
          { cell: 0, generated: true, lastCastAt: now - 10 },
          { cell: 1, generated: true, lastCastAt: now - 500 },
        ],
        now,
      ),
    ).toEqual({ cell: 1, readyAt: now - 500 + CELL_COOLDOWN_SECONDS });
  });

  it('refuses an empty list', () => {
    expect(() => pickCell([], now)).toThrow(RangeError);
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

  it('refuses a value that is no result code', () => {
    expect(() => tallyResult(new Map(), 7n)).toThrow(RangeError);
  });
});

describe('isContainerCode', () => {
  it('knows the container codes 49 to 57', () => {
    expect([48, 49, 57, 58].map(isContainerCode)).toEqual([false, true, true, false]);
  });
});

describe('purchaseCandidates', () => {
  it('puts what the balance covers first, in progression order', () => {
    const candidates = purchaseCandidates(70n);
    expect(candidates[0]).toBe(cargoSku(1, 2));
    expect(shopItemBySku(cargoSku(1, 2)).price).toBeLessThanOrEqual(70);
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
