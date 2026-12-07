import {
  BEGINNER_TABLE,
  CAST_RESULT,
  HOOKED_RESULT_FLAG,
  cellIndex,
  getBeginnerTable,
  getLakeZoneTable,
  lookupInTable,
  type LakeZoneEntry,
} from '@deeppull/game-data';
import { describe, expect, it } from 'vitest';

import { checkRecord, magnetMet, resultName, type CheckedRecord } from './verify.ts';

/**
 * The cases of `RevealLogic._castConsistent` and `_contentPossible`, and of the contract test
 * `reveal.test.ts`, on the same table: Village Pond, Shore zone.
 */

const POND = 1;
/** Cell A1 lies on the shoreline. */
const SHORE_CELL = 0;
/** The rope at level 1 lifts 2 kg. */
const ROPE = 2_000;

/** Codes that Village Pond Shore holds. */
const CODE = {
  empty: 0,
  bottleCaps: 1, // 50 g, Junk
  fencePanel: 6, // 8 kg
  charcoalIron: 27, // 3.5 kg: Almost for the rope
  sewingMachine: 31, // 30 kg: Immovable for the rope
  tinCoinBox: 49, // 1.2 kg container, holds Junk to Epic
  oldGrenade: 58, // 0.6 kg hazard
} as const;

function entryOf(code: number): LakeZoneEntry {
  const entry = getLakeZoneTable(POND, 0).entries.find((candidate) => candidate.code === code);
  if (entry === undefined) throw new Error(`Code ${code} is not in the Village Pond Shore table.`);
  return entry;
}

/** The first roll of a code: the roll the contract test sets for its cell. */
function rollOf(code: number): number {
  return entryOf(code).lowerBound;
}

function wordOf(code: number): bigint {
  return entryOf(code).word;
}

function record(overrides: Partial<CheckedRecord> = {}): CheckedRecord {
  return {
    lakeId: POND,
    cell: SHORE_CELL,
    capacityGrams: ROPE,
    opened: false,
    beginnerLuck: false,
    ...overrides,
  };
}

describe('checkRecord', () => {
  it('finds an empty cell consistent with Empty only', () => {
    const roll = rollOf(CODE.empty);
    const empty = checkRecord(record(), { roll, result: CAST_RESULT.empty, outcome: 0n });
    expect(empty).toEqual({ entry: entryOf(CODE.empty), expected: 'Empty', consistent: true });

    const caught = checkRecord(record(), {
      roll,
      result: CAST_RESULT.caught,
      outcome: wordOf(CODE.bottleCaps),
    });
    expect(caught.consistent).toBe(false);
  });

  it('looks the roll up anywhere in the range of an entry', () => {
    const caps = entryOf(CODE.bottleCaps);
    const last = caps.lowerBound + caps.slots - 1;
    const check = checkRecord(record(), {
      roll: last,
      result: CAST_RESULT.caught,
      outcome: caps.word,
    });
    expect(check.entry).toBe(caps);
    expect(check.consistent).toBe(true);
    // One roll further is the next entry of the table.
    expect(checkRecord(record(), { roll: last + 1, result: 0, outcome: 0n }).entry).not.toBe(caps);
  });

  it('uses the table of the zone the cell lies in', () => {
    const deepCell = cellIndex(5, 5);
    const roll = 40_000;
    const check = checkRecord(record({ cell: deepCell }), { roll, result: 0, outcome: 0n });
    expect(check.entry).toBe(lookupInTable(getLakeZoneTable(POND, 2), roll));
  });

  it('uses the beginner table for a beginner cast, which never carries the hooked flag', () => {
    expect(BEGINNER_TABLE).toBe(3);
    const roll = 0;
    const entry = lookupInTable(getBeginnerTable(POND), roll);
    const lucky = record({ beginnerLuck: true });
    const caught = checkRecord(lucky, { roll, result: CAST_RESULT.caught, outcome: entry.word });
    expect(caught).toEqual({ entry, expected: 'Caught or Cargo full', consistent: true });
    expect(
      checkRecord(lucky, {
        roll,
        result: CAST_RESULT.caught + HOOKED_RESULT_FLAG,
        outcome: entry.word,
      }).consistent,
    ).toBe(false);
    // Roll 0 of the Shore table is Empty, so the same values do not fit an ordinary cast.
    expect(
      checkRecord(record(), { roll, result: CAST_RESULT.caught, outcome: entry.word }).consistent,
    ).toBe(false);
  });

  it('reads an item that fits as Caught with its word or as Cargo full without one', () => {
    const roll = rollOf(CODE.bottleCaps);
    const word = wordOf(CODE.bottleCaps);
    const caught = checkRecord(record(), { roll, result: CAST_RESULT.caught, outcome: word });
    expect(caught).toEqual({
      entry: entryOf(CODE.bottleCaps),
      expected: 'Caught or Cargo full',
      consistent: true,
    });
    const full = checkRecord(record(), { roll, result: CAST_RESULT.cargoFull, outcome: 0n });
    expect(full.consistent).toBe(true);

    expect(
      checkRecord(record(), { roll, result: CAST_RESULT.caught, outcome: 0n }).consistent,
    ).toBe(false);
    expect(
      checkRecord(record(), { roll, result: CAST_RESULT.cargoFull, outcome: word }).consistent,
    ).toBe(false);
  });

  it('finds the word of another item inconsistent', () => {
    const check = checkRecord(record(), {
      roll: rollOf(CODE.bottleCaps),
      result: CAST_RESULT.caught,
      outcome: wordOf(CODE.fencePanel),
    });
    expect(check.consistent).toBe(false);
  });

  it('puts each strain level at its bound: 2 and 8 times the capacity', () => {
    const roll = rollOf(CODE.fencePanel); // 8 kg
    const strainAt = (capacityGrams: number) =>
      [
        CAST_RESULT.caught,
        CAST_RESULT.stuckAlmost,
        CAST_RESULT.stuckHeavy,
        CAST_RESULT.stuckImmovable,
      ].filter(
        (result) =>
          checkRecord(record({ capacityGrams }), {
            roll,
            result,
            outcome: result === CAST_RESULT.caught ? wordOf(CODE.fencePanel) : 0n,
          }).consistent,
      );

    expect(strainAt(8_000)).toEqual([CAST_RESULT.caught]);
    expect(strainAt(7_999)).toEqual([CAST_RESULT.stuckAlmost]);
    expect(strainAt(4_000)).toEqual([CAST_RESULT.stuckAlmost]);
    expect(strainAt(3_999)).toEqual([CAST_RESULT.stuckHeavy]);
    expect(strainAt(1_000)).toEqual([CAST_RESULT.stuckHeavy]);
    expect(strainAt(999)).toEqual([CAST_RESULT.stuckImmovable]);
  });

  it('names the strain the table expects and wants no outcome with it', () => {
    const almost = checkRecord(record(), {
      roll: rollOf(CODE.charcoalIron),
      result: CAST_RESULT.stuckAlmost,
      outcome: 0n,
    });
    expect(almost.expected).toBe('Stuck: almost');
    expect(almost.consistent).toBe(true);

    const immovable = checkRecord(record(), {
      roll: rollOf(CODE.sewingMachine),
      result: CAST_RESULT.stuckImmovable,
      outcome: 0n,
    });
    expect(immovable.expected).toBe('Stuck: immovable');
    expect(immovable.consistent).toBe(true);

    // The wrong strain, and a strain that names an outcome.
    expect(
      checkRecord(record(), {
        roll: rollOf(CODE.sewingMachine),
        result: CAST_RESULT.stuckHeavy,
        outcome: 0n,
      }).consistent,
    ).toBe(false);
    expect(
      checkRecord(record(), {
        roll: rollOf(CODE.charcoalIron),
        result: CAST_RESULT.stuckAlmost,
        outcome: wordOf(CODE.charcoalIron),
      }).consistent,
    ).toBe(false);
  });

  it('finds a catch of something too heavy inconsistent', () => {
    const check = checkRecord(record(), {
      roll: rollOf(CODE.fencePanel),
      result: CAST_RESULT.caught,
      outcome: wordOf(CODE.fencePanel),
    });
    expect(check).toMatchObject({ expected: 'Stuck: heavy', consistent: false });
  });

  it('reads a hazard that fits as Hazard with its word, never as a catch', () => {
    const roll = rollOf(CODE.oldGrenade);
    const word = wordOf(CODE.oldGrenade);
    const hazard = checkRecord(record(), { roll, result: CAST_RESULT.hazard, outcome: word });
    expect(hazard).toMatchObject({ expected: 'Hazard', consistent: true });

    expect(
      checkRecord(record(), { roll, result: CAST_RESULT.caught, outcome: word }).consistent,
    ).toBe(false);
    expect(
      checkRecord(record(), { roll, result: CAST_RESULT.hazard, outcome: 0n }).consistent,
    ).toBe(false);
    expect(
      checkRecord(record(), { roll, result: CAST_RESULT.cargoFull, outcome: 0n }).consistent,
    ).toBe(false);
  });

  it('reads a hazard heavier than the magnet as a strain', () => {
    const check = checkRecord(record({ capacityGrams: 500 }), {
      roll: rollOf(CODE.oldGrenade),
      result: CAST_RESULT.stuckAlmost,
      outcome: 0n,
    });
    expect(check).toMatchObject({ expected: 'Stuck: almost', consistent: true });
  });

  it('accepts a content of a tier the container holds', () => {
    const check = checkRecord(record({ opened: true }), {
      roll: rollOf(CODE.tinCoinBox),
      result: CAST_RESULT.caught,
      outcome: wordOf(CODE.tinCoinBox),
      content: 101,
    });
    expect(check).toEqual({
      entry: entryOf(CODE.tinCoinBox),
      expected: 'Caught or Cargo full; content from Junk to Epic',
      consistent: true,
    });
  });

  it('refuses a content of a tier the container cannot hold, or outside the range', () => {
    const opened = record({ opened: true });
    const box = { roll: rollOf(CODE.tinCoinBox), result: 1, outcome: wordOf(CODE.tinCoinBox) };
    // The Tin Coin Box has no Legendary weight: 121 is the Royal Crown.
    expect(checkRecord(opened, { ...box, content: 121 }).consistent).toBe(false);
    // 117 is the Gold Pocket Watch, an Epic content the box can hold.
    expect(checkRecord(opened, { ...box, content: 117 }).consistent).toBe(true);
    expect(checkRecord(opened, { ...box, content: 200 }).consistent).toBe(false);
    expect(checkRecord(opened, { ...box, content: 100 }).consistent).toBe(false);
    expect(checkRecord(opened, { ...box, content: 0 }).consistent).toBe(false);
  });

  it('refuses a content on a record that held no container', () => {
    const opened = record({ opened: true });
    const caps = {
      roll: rollOf(CODE.bottleCaps),
      result: CAST_RESULT.caught,
      outcome: wordOf(CODE.bottleCaps),
    };
    const withContent = checkRecord(opened, { ...caps, content: 105 });
    expect(withContent).toMatchObject({
      expected: 'Caught or Cargo full; no content',
      consistent: false,
    });
    expect(checkRecord(opened, { ...caps, content: 0 }).consistent).toBe(true);
  });

  it('wants no content from a container that slipped back as Cargo full', () => {
    const opened = record({ opened: true });
    const full = { roll: rollOf(CODE.tinCoinBox), result: CAST_RESULT.cargoFull, outcome: 0n };
    expect(checkRecord(opened, { ...full, content: 0 }).consistent).toBe(true);
    expect(checkRecord(opened, { ...full, content: 101 }).consistent).toBe(false);
  });

  it('ignores a content on a record that was never opened, and needs one when it was', () => {
    const box = {
      roll: rollOf(CODE.tinCoinBox),
      result: CAST_RESULT.caught,
      outcome: wordOf(CODE.tinCoinBox),
    };
    const closed = checkRecord(record(), { ...box, content: 121 });
    expect(closed).toMatchObject({ expected: 'Caught or Cargo full', consistent: true });
    expect(checkRecord(record({ opened: true }), box).consistent).toBe(false);
  });

  it('finds a result code outside the seven results inconsistent', () => {
    for (const result of [7, 15, 16]) {
      const check = checkRecord(record(), { roll: rollOf(CODE.empty), result, outcome: 0n });
      expect(check.consistent).toBe(false);
    }
  });

  it('reads a hooked result code as its result (ADR 0015)', () => {
    const hooked = CAST_RESULT.empty + HOOKED_RESULT_FLAG;
    const check = checkRecord(record(), { roll: rollOf(CODE.empty), result: hooked, outcome: 0n });
    expect(check.consistent).toBe(true);
  });
});

describe('resultName', () => {
  it('names every result and admits an unknown one', () => {
    expect(resultName(CAST_RESULT.empty)).toBe('Empty');
    expect(resultName(CAST_RESULT.caught)).toBe('Caught');
    expect(resultName(CAST_RESULT.hazard)).toBe('Hazard');
    expect(resultName(CAST_RESULT.cargoFull)).toBe('Cargo full');
    expect(resultName(CAST_RESULT.stuckAlmost)).toBe('Stuck: almost');
    expect(resultName(CAST_RESULT.stuckHeavy)).toBe('Stuck: heavy');
    expect(resultName(CAST_RESULT.stuckImmovable)).toBe('Stuck: immovable');
    expect(resultName(7)).toBe('Unknown result 7');
    expect(resultName(CAST_RESULT.stuckHeavy + HOOKED_RESULT_FLAG)).toBe('Stuck: heavy');
  });

  it('names what the magnet met', () => {
    expect(magnetMet(CAST_RESULT.caught + HOOKED_RESULT_FLAG)).toBe('The object lying in the cell');
    expect(magnetMet(CAST_RESULT.caught)).toBe('A drifter');
    expect(magnetMet(16)).toBe('Unknown');
  });
});
