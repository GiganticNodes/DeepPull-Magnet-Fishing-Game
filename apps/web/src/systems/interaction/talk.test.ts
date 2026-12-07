import {
  CAST_RESULT,
  DIRECT_ITEMS,
  entryWordValue,
  lakebedEntryByCode,
  packOutcomeWord,
} from '@deeppull/game-data';
import { describe, expect, it } from 'vitest';

import type { OwnRecord } from '../../state/record-book.ts';
import { bestTierSold } from './talk.ts';

const HANDLE = `0x${'00'.repeat(32)}` as const;

const byTier = [...DIRECT_ITEMS].sort((a, b) => a.tier - b.tier);
const LOW = byTier[0];
const HIGH = byTier.at(-1);
if (LOW === undefined || HIGH === undefined || LOW.tier === HIGH.tier) {
  throw new Error('The catalog needs items of two tiers for these tests.');
}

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

const BEFORE = { cargoEpoch: [0, 0, 0, 0] };
const HOLD_SOLD = { cargoEpoch: [1, 0, 0, 0] };

describe('bestTierSold', () => {
  it('is undefined when nothing was sold', () => {
    expect(bestTierSold([record(0n, LOW.code)], BEFORE, BEFORE)).toBeUndefined();
  });

  it('takes the best tier of a hold sold whole', () => {
    const records = [record(0n, LOW.code), record(1n, HIGH.code)];
    expect(bestTierSold(records, BEFORE, HOLD_SOLD)).toBe(HIGH.tier);
  });

  it('takes the records sold on their own when no epoch rose', () => {
    const records = [record(0n, LOW.code, { sold: true }), record(1n, HIGH.code)];
    expect(bestTierSold(records, BEFORE, BEFORE, new Set([0n]))).toBe(LOW.tier);
  });

  it('leaves out of a whole hold the records sold on their own before it', () => {
    const records = [record(0n, HIGH.code, { sold: true }), record(1n, LOW.code)];
    expect(bestTierSold(records, BEFORE, HOLD_SOLD)).toBe(LOW.tier);
  });

  it('calls a sale of closed containers only junk', () => {
    const container = lakebedEntryByCode(49);
    expect(container.kind).toBe('container');
    expect(bestTierSold([record(0n, 49)], BEFORE, BEFORE, new Set([0n]))).toBe(0);
  });
});
