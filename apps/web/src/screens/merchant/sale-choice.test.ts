import {
  CAST_RESULT,
  entryWordValue,
  lakebedEntryByCode,
  packOutcomeWord,
} from '@deeppull/game-data';
import { describe, expect, it } from 'vitest';

import { inventoryOf, type CargoHold } from '../../knowledge/inventory.ts';
import type { OwnRecord } from '../../state/record-book.ts';
import {
  cargoReading,
  chosenItem,
  chosenItems,
  choosable,
  holdChoice,
  listed,
  saleProgressLine,
  sellAllLabel,
  sellSelectedLabel,
  toggled,
} from './sale-choice.ts';

const HANDLE = `0x${'00'.repeat(32)}` as const;
const WRENCH = 16;
const TIN_COIN_BOX = 49;

function record(id: bigint, code: number, overrides: Partial<OwnRecord> = {}): OwnRecord {
  const entry = lakebedEntryByCode(code);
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
    sold: false,
    exhibitState: 0,
    result: CAST_RESULT.caught,
    hooked: true,
    outcome: packOutcomeWord({ code, grams: entry.grams, value: entryWordValue(entry) }),
    contentCode: 0,
    handles: { outcome: HANDLE, contentCode: HANDLE },
    ...overrides,
  };
}

const HOLDER = { magnetLevel: [3, 1, 0, 0], cargoEpoch: [0, 0, 0, 0] };

function holds(): CargoHold[] {
  return inventoryOf(
    [
      record(0n, WRENCH),
      record(1n, TIN_COIN_BOX),
      record(2n, TIN_COIN_BOX, { opened: true, contentCode: 105 }),
      record(3n, WRENCH, { vehicleClass: 2, toolClass: 2 }),
    ],
    HOLDER,
  );
}

function hold(index: number): CargoHold {
  const found = holds()[index];
  if (found === undefined) throw new Error(`No hold ${index}.`);
  return found;
}

describe('the catches a hold lists', () => {
  it('lists every catch newest first and lets only sellable ones be ticked', () => {
    expect(listed(hold(0)).map((held) => held.record.id)).toEqual([2n, 1n, 0n]);
    // The closed container is listed, greyed, but cannot be ticked: it sells for nothing.
    expect(choosable(hold(0)).map((held) => held.record.id)).toEqual([2n, 0n]);
  });
});

describe('holdChoice', () => {
  it('is clear, partly ticked, or ticked as the catches of the hold are', () => {
    expect(holdChoice(hold(0), new Set())).toEqual({ checked: false, indeterminate: false });
    expect(holdChoice(hold(0), new Set([0n]))).toEqual({ checked: false, indeterminate: true });
    expect(holdChoice(hold(0), new Set([0n, 2n]))).toEqual({ checked: true, indeterminate: false });
  });

  it('is never ticked for a hold with nothing to tick', () => {
    const closedOnly = inventoryOf([record(0n, TIN_COIN_BOX)], HOLDER)[0];
    if (closedOnly === undefined) throw new Error('No hold.');
    expect(holdChoice(closedOnly, new Set([0n]))).toEqual({
      checked: false,
      indeterminate: false,
    });
  });
});

describe('toggled', () => {
  it('ticks and clears a group of records', () => {
    const on = toggled(new Set([9n]), [1n, 2n], true);
    expect([...on]).toEqual([9n, 1n, 2n]);
    expect([...toggled(on, [1n, 9n], false)]).toEqual([2n]);
  });
});

describe('chosenItems', () => {
  it('prices the ticked catches of every hold and drops what is no longer held', () => {
    const chosen = chosenItems(holds(), new Set([0n, 1n, 3n, 42n]));
    const wrench = lakebedEntryByCode(WRENCH);
    expect(chosen).toEqual([
      { vehicleClass: 1, recordId: 0n, value: BigInt(entryWordValue(wrench)) },
      { vehicleClass: 2, recordId: 3n, value: BigInt(entryWordValue(wrench)) },
    ]);
  });

  it('prices an opened container at its content', () => {
    const [opened] = listed(hold(0));
    if (opened === undefined) throw new Error('No catch.');
    expect(chosenItem(hold(0), opened)).toEqual({ vehicleClass: 1, recordId: 2n, value: 35n });
  });
});

describe('cargoReading', () => {
  it('waits for every hold, fails with any, and is empty only when all are', () => {
    expect(cargoReading({ value: undefined, isError: false })).toBe('reading');
    expect(cargoReading({ value: undefined, isError: true })).toBe('failed');
    const empty = { grams: 0n, value: 0n };
    expect(cargoReading({ value: [empty, empty], isError: false })).toBe('empty');
    expect(cargoReading({ value: [empty, { grams: 800n, value: 0n }], isError: false })).toBe(
      'loaded',
    );
    expect(cargoReading({ value: [{ grams: 0n, value: 40n }], isError: false })).toBe('loaded');
  });
});

describe('labels', () => {
  it('names the count and the coins of a sale', () => {
    expect(sellSelectedLabel(0, 0n)).toBe('Sell selected');
    expect(sellSelectedLabel(3, 1_250n)).toBe('Sell selected (3): 1,250 coins');
    expect(sellAllLabel(undefined)).toBe('Sell all');
    expect(sellAllLabel(4_800n)).toBe('Sell all: 4,800 coins');
  });

  it('shows one progress line for a sale of several transactions only', () => {
    expect(saleProgressLine({ done: 0, total: 1 })).toBeUndefined();
    expect(saleProgressLine({ done: 0, total: 3 })).toBe('Selling, part 1 of 3.');
    expect(saleProgressLine({ done: 3, total: 3 })).toBe('Selling, part 3 of 3.');
  });
});
