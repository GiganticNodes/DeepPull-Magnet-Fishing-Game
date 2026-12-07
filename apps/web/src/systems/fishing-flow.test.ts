import {
  CAST_RESULT,
  MIN_CAST_INTERVAL_SECONDS,
  cellIndex,
  entryWordValue,
  forClass,
  lakebedEntryByCode,
  packOutcomeWord,
} from '@deeppull/game-data';
import { describe, expect, it } from 'vitest';

import type { TransactionPhase } from '../chain/transaction-machine.ts';
import {
  castBlocker,
  castView,
  lineStage,
  outcomeStage,
  strainLevel,
  toolCapacityGrams,
  usableTools,
  type Angler,
  type CastView,
} from './fishing-flow.ts';

const NEWCOMER: Angler = {
  vehicleClass: 1,
  cableLevel: 1,
  magnetLevel: [1, 0, 0, 0],
  lastCastAt: 0n,
};

const CRANE_DRIVER: Angler = {
  vehicleClass: 4,
  cableLevel: 3,
  magnetLevel: [3, 3, 3, 2],
  lastCastAt: 0n,
};

/** The outcome word of a lakebed entry, as the lake tables hold it. */
function wordOf(code: number): bigint {
  const entry = lakebedEntryByCode(code);
  return packOutcomeWord({ code, grams: entry.grams, value: entryWordValue(entry) });
}

const SHORE_CELL = cellIndex(0, 0);
const MID_CELL = cellIndex(2, 2);
const DEEP_CELL = cellIndex(5, 5);
/** The shore cells a player casts from: the middle of the west bank and the corner. */
const WEST_BANK = cellIndex(0, 5);
const CORNER = cellIndex(0, 0);

describe('usableTools', () => {
  it('gives a newcomer the hand rope', () => {
    expect(usableTools(NEWCOMER, 1)).toEqual([1]);
  });

  it('offers the hand rope and the magnet of the current vehicle only', () => {
    expect(usableTools(CRANE_DRIVER, 4)).toEqual([1, 4]);
    expect(usableTools({ ...CRANE_DRIVER, vehicleClass: 2 }, 4)).toEqual([1, 2]);
  });

  it('leaves out tools the lake does not allow', () => {
    // Forest Lake takes the rope and the pickup winch.
    expect(usableTools({ ...CRANE_DRIVER, vehicleClass: 3 }, 2)).toEqual([1]);
  });

  it('knows the capacity of an owned magnet', () => {
    expect(toolCapacityGrams(NEWCOMER, 1)).toBe(2_000);
    expect(toolCapacityGrams(CRANE_DRIVER, 4)).toBe(900_000);
    expect(toolCapacityGrams(NEWCOMER, 2)).toBeUndefined();
  });
});

describe('castBlocker', () => {
  it('lets a newcomer cast at the shore', () => {
    expect(castBlocker(NEWCOMER, SHORE_CELL, 1, 1_000, CORNER)).toBeUndefined();
  });

  it('measures the reach from the shore cell cast from, not from the nearest bank (ADR 0016)', () => {
    // A Mid cell 3 cells out is in reach of the starting cable from the corner.
    expect(castBlocker(NEWCOMER, MID_CELL, 1, 1_000, CORNER)).toBeUndefined();
    // The far bank is Shore, yet out of reach from the west bank until the cable reaches it.
    expect(castBlocker(NEWCOMER, cellIndex(11, 5), 1, 1_000, WEST_BANK)).toEqual({
      kind: 'reach',
      needed: 3,
    });
    expect(castBlocker(NEWCOMER, DEEP_CELL, 1, 1_000, WEST_BANK)).toEqual({
      kind: 'reach',
      needed: 2,
    });
    expect(
      castBlocker({ ...NEWCOMER, cableLevel: 2 }, DEEP_CELL, 1, 1_000, WEST_BANK),
    ).toBeUndefined();
    expect(castBlocker(CRANE_DRIVER, DEEP_CELL, 4, 1_000, CORNER)).toBeUndefined();
  });

  it('lets the same cell take the next cast once the line settled (ADR 0015)', () => {
    const angler = { ...NEWCOMER, lastCastAt: 1_000n };
    const ready = 1_000 + forClass(MIN_CAST_INTERVAL_SECONDS, 1);
    expect(castBlocker(angler, SHORE_CELL, 1, ready, CORNER)).toBeUndefined();
  });

  it('waits for the interval of the tool after the last cast', () => {
    const angler = { ...CRANE_DRIVER, lastCastAt: 1_000n };
    const ropeReady = 1_000 + forClass(MIN_CAST_INTERVAL_SECONDS, 1);
    const craneReady = 1_000 + forClass(MIN_CAST_INTERVAL_SECONDS, 4);
    expect(castBlocker(angler, SHORE_CELL, 1, ropeReady - 1, CORNER)).toEqual({
      kind: 'interval',
      readyAt: ropeReady,
    });
    expect(castBlocker(angler, SHORE_CELL, 1, ropeReady, CORNER)).toBeUndefined();
    expect(castBlocker(angler, SHORE_CELL, 4, craneReady - 1, CORNER)).toEqual({
      kind: 'interval',
      readyAt: craneReady,
    });
  });
});

describe('castView', () => {
  it('reads an empty cast and a full cargo without an outcome', () => {
    expect(castView(CAST_RESULT.empty, 0n, 2_000, false)).toEqual({ kind: 'empty' });
    expect(castView(CAST_RESULT.cargoFull, 0n, 2_000, false)).toEqual({ kind: 'cargoFull' });
  });

  it('reads a caught item with its weight and price', () => {
    const view = castView(CAST_RESULT.caught, wordOf(1), 2_000, false);
    expect(view).toMatchObject({
      kind: 'caught',
      entry: { name: 'Bottle Caps', kind: 'item' },
      grams: 50,
      value: 5,
    });
  });

  it('reads a caught container as worth nothing until it is opened', () => {
    const view = castView(CAST_RESULT.caught, wordOf(49), 2_000, false);
    expect(view).toMatchObject({
      kind: 'caught',
      entry: { name: 'Tin Coin Box', kind: 'container' },
      grams: 1_200,
      value: 0,
    });
  });

  it('reads a hazard as a penalty, or as a bounty with the kit', () => {
    const word = wordOf(58);
    expect(castView(CAST_RESULT.hazard, word, 2_000, false)).toMatchObject({
      kind: 'hazard',
      entry: { name: 'Old Grenade' },
      coins: 50,
      defused: false,
    });
    expect(castView(CAST_RESULT.hazard, word, 2_000, true)).toMatchObject({
      coins: 50,
      defused: true,
    });
  });

  it('reads the three strain levels with their weight bounds', () => {
    expect(castView(CAST_RESULT.stuckAlmost, 0n, 5_000, false)).toEqual({
      kind: 'stuck',
      strain: 'almost',
      bound: { aboveGrams: 5_000, atMostGrams: 10_000 },
    });
    expect(castView(CAST_RESULT.stuckHeavy, 0n, 5_000, false)).toMatchObject({
      strain: 'heavy',
      bound: { aboveGrams: 10_000, atMostGrams: 40_000 },
    });
    expect(castView(CAST_RESULT.stuckImmovable, 0n, 5_000, false)).toMatchObject({
      strain: 'immovable',
      bound: { aboveGrams: 40_000, atMostGrams: undefined },
    });
  });

  it('refuses records that contradict themselves, without repeating their content', () => {
    expect(() => castView(7, 0n, 2_000, false)).toThrow('The cast result is outside 0 to 6.');
    expect(() => castView(CAST_RESULT.caught, wordOf(58), 2_000, false)).toThrow(
      'A caught record holds a hazard.',
    );
    expect(() => castView(CAST_RESULT.hazard, wordOf(1), 2_000, false)).toThrow(
      'A hazard record holds no hazard.',
    );
  });
});

describe('lineStage', () => {
  const caught = castView(CAST_RESULT.caught, wordOf(1), 2_000, false);

  it('follows a cast through the stages of PRD 13.3', () => {
    const stages = (
      ['preparing', 'pending', 'confirmed', 'decrypting', 'done'] satisfies TransactionPhase[]
    ).map((phase) => lineStage({ phase, action: 'cast' }, caught));
    expect(stages).toEqual(['windup', 'sinking', 'tension', 'reeling', 'lifted']);
  });

  it('rests when nothing runs, when the cast failed, and for every other action', () => {
    expect(lineStage({ phase: 'idle', action: undefined }, caught)).toBe('rest');
    expect(lineStage({ phase: 'failed', action: 'cast' }, caught)).toBe('rest');
    expect(lineStage({ phase: 'pending', action: 'travel' }, caught)).toBe('rest');
    expect(lineStage({ phase: 'done', action: 'cast' }, undefined)).toBe('rest');
  });

  it('ends every result with its own stage', () => {
    const views: [CastView, string][] = [
      [castView(CAST_RESULT.empty, 0n, 2_000, false), 'bare'],
      [caught, 'lifted'],
      [castView(CAST_RESULT.cargoFull, 0n, 2_000, false), 'dropped'],
      [castView(CAST_RESULT.stuckHeavy, 0n, 2_000, false), 'snapback'],
      [castView(CAST_RESULT.hazard, wordOf(58), 2_000, false), 'blast'],
      [castView(CAST_RESULT.hazard, wordOf(58), 2_000, true), 'defused'],
    ];
    for (const [view, stage] of views) expect(outcomeStage(view), view.kind).toBe(stage);
  });

  it('strains harder the heavier the object is', () => {
    expect(strainLevel(undefined)).toBe(0);
    expect(strainLevel(caught)).toBe(0);
    expect(strainLevel(castView(CAST_RESULT.stuckAlmost, 0n, 2_000, false))).toBe(1);
    expect(strainLevel(castView(CAST_RESULT.stuckHeavy, 0n, 2_000, false))).toBe(2);
    expect(strainLevel(castView(CAST_RESULT.stuckImmovable, 0n, 2_000, false))).toBe(3);
  });
});
