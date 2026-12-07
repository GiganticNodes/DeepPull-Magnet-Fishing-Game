import {
  CAST_RESULT,
  TREASURE_MAP_CODE,
  entryWordValue,
  lakebedEntryByCode,
  packOutcomeWord,
  type CastResult,
} from '@deeppull/game-data';
import { describe, expect, it } from 'vitest';

import type { OwnRecord } from '../state/record-book.ts';
import { LAST_DAY_SECONDS, heldItem, inventoryOf, saleWarnings } from './inventory.ts';

const HANDLE = `0x${'00'.repeat(32)}` as const;

function wordOf(code: number): bigint {
  const entry = lakebedEntryByCode(code);
  return packOutcomeWord({ code, grams: entry.grams, value: entryWordValue(entry) });
}

function record(
  id: bigint,
  code: number,
  overrides: Partial<OwnRecord> = {},
  result: CastResult = CAST_RESULT.caught,
): OwnRecord {
  return {
    id,
    lakeId: 1,
    cell: 0,
    toolClass: 1,
    vehicleClass: 1,
    capacityGrams: 5_000,
    cargoEpoch: 0,
    timestamp: 1_000,
    opened: false,
    exhibitState: 0,
    sold: false,
    result,
    hooked: true,
    outcome: result === CAST_RESULT.caught ? wordOf(code) : 0n,
    contentCode: 0,
    handles: { outcome: HANDLE, contentCode: HANDLE },
    ...overrides,
  };
}

const STARTER = { magnetLevel: [3, 0, 0, 0], cargoEpoch: [2, 0, 0, 0] };

describe('inventoryOf', () => {
  it('holds the catches of the current cargo epoch only', () => {
    const records = [
      record(0n, 1, { cargoEpoch: 1 }),
      record(1n, 1, { cargoEpoch: 2 }),
      record(2n, 16, { cargoEpoch: 2 }),
      record(3n, 0, { cargoEpoch: 2 }, CAST_RESULT.empty),
      record(4n, 0, { cargoEpoch: 2 }, CAST_RESULT.stuckHeavy),
    ];
    const [starter] = inventoryOf(records, STARTER);
    expect(starter?.items.map((held) => held.record.id)).toEqual([1n, 2n]);
  });

  it('leaves out a record sold on its own', () => {
    const records = [
      record(0n, 1, { cargoEpoch: 2, sold: true }),
      record(1n, 16, { cargoEpoch: 2 }),
    ];
    const [starter] = inventoryOf(records, STARTER);
    expect(starter?.items.map((held) => held.record.id)).toEqual([1n]);
  });

  it('gives a hold to every owned vehicle and keeps their catches apart', () => {
    const holder = { magnetLevel: [3, 1, 0, 0], cargoEpoch: [0, 0, 0, 0] };
    const records = [record(0n, 1), record(1n, 17, { vehicleClass: 2, toolClass: 2 })];
    const holds = inventoryOf(records, holder);
    expect(holds.map((hold) => [hold.vehicleClass, hold.items.length])).toEqual([
      [1, 1],
      [2, 1],
    ]);
  });

  it('lists closed containers as unopened', () => {
    const records = [
      record(0n, 49),
      record(1n, 49, { opened: true, contentCode: 105 }),
      record(2n, 1),
    ];
    const [starter] = inventoryOf(records, { ...STARTER, cargoEpoch: [0, 0, 0, 0] });
    expect(starter?.unopened.map((held) => held.record.id)).toEqual([0n]);
  });
});

describe('heldItem', () => {
  it('reads an item with its weight and price', () => {
    expect(heldItem(record(0n, 16))).toMatchObject({
      kind: 'item',
      item: { name: 'Wrench' },
      grams: 800,
      value: 15,
    });
  });

  it('gives a closed container no value and an opened one the value of its content', () => {
    expect(heldItem(record(0n, 49))).toMatchObject({
      kind: 'container',
      content: undefined,
      value: 0,
    });
    const opened = heldItem(record(1n, 49, { opened: true, contentCode: 105 }));
    expect(opened).toMatchObject({ kind: 'container', content: { code: 105, tier: 1 }, value: 35 });
  });

  it('gives a treasure map no coin value', () => {
    const map = heldItem(record(0n, 49, { opened: true, contentCode: TREASURE_MAP_CODE }));
    expect(map).toMatchObject({ content: { name: 'Torn Treasure Map' }, value: 0 });
  });
});

describe('saleWarnings', () => {
  const END = 1_000_000;

  it('warns about closed containers before a sale', () => {
    const [starter] = inventoryOf([record(0n, 49)], { ...STARTER, cargoEpoch: [0, 0, 0, 0] });
    if (starter === undefined) throw new Error('No hold.');
    expect(saleWarnings(starter, true, 0, END)).toEqual([{ kind: 'unopened', count: 1 }]);
  });

  it('warns about unsold cargo in the last day of the season only', () => {
    const [starter] = inventoryOf([], STARTER);
    if (starter === undefined) throw new Error('No hold.');
    expect(saleWarnings(starter, true, END - LAST_DAY_SECONDS - 1, END)).toEqual([]);
    expect(saleWarnings(starter, true, END - 3_600, END)).toEqual([
      { kind: 'lastDay', secondsLeft: 3_600 },
    ]);
    expect(saleWarnings(starter, false, END - 3_600, END)).toEqual([]);
    expect(saleWarnings(starter, true, END + 1, END)).toEqual([]);
  });
});
