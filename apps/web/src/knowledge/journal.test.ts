import {
  CAST_RESULT,
  COLLECTION_SIZE,
  TREASURE_MAP_CODE,
  entryWordValue,
  lakebedEntryByCode,
  packOutcomeWord,
  type CastResult,
} from '@deeppull/game-data';
import { describe, expect, it } from 'vitest';

import type { OwnRecord } from '../state/record-book.ts';
import { journalOf, type JournalEntry } from './journal.ts';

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
  const lifted = result === CAST_RESULT.caught || result === CAST_RESULT.hazard;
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
    outcome: lifted ? wordOf(code) : 0n,
    contentCode: 0,
    handles: { outcome: HANDLE, contentCode: HANDLE },
    ...overrides,
  };
}

function entryOf(journal: readonly JournalEntry[], code: number): JournalEntry {
  const found = journal.find((candidate) => candidate.entry.code === code);
  if (found === undefined) throw new Error(`No journal entry for code ${code}.`);
  return found;
}

const NO_MUSEUM = { itemMask: 0n, contentMask: 0 };

describe('journalOf', () => {
  it('lists the 124 entries by kind, none found before the first cast', () => {
    const journal = journalOf([], undefined);
    expect(journal).toHaveLength(COLLECTION_SIZE);
    expect(journal).toHaveLength(124);
    const codes = journal.map((candidate) => candidate.entry.code);
    expect(codes.slice(0, 3)).toEqual([1, 2, 3]);
    // The second item block follows the first (ADR 0022), then containers and hazards.
    expect(codes.slice(47, 49)).toEqual([48, 62]);
    expect(codes.slice(86, 88)).toEqual([100, 49]);
    expect(codes.slice(98, 102)).toEqual([60, 61, 101, 102]);
    expect(codes.at(-1)).toBe(124);
    expect(journal.every((candidate) => !candidate.found && candidate.count === 0)).toBe(true);
    expect(journal.filter((candidate) => candidate.entry.kind === 'item')).toHaveLength(87);
    expect(journal.filter((candidate) => candidate.entry.kind === 'container')).toHaveLength(9);
    expect(journal.filter((candidate) => candidate.entry.kind === 'hazard')).toHaveLength(4);
    expect(journal.filter((candidate) => candidate.entry.kind === 'content')).toHaveLength(24);
  });

  it('finds caught items and containers and counts every catch', () => {
    const journal = journalOf([record(0n, 1), record(1n, 1), record(2n, 49)], NO_MUSEUM);
    expect(entryOf(journal, 1)).toMatchObject({ found: true, count: 2 });
    expect(entryOf(journal, 49)).toMatchObject({ found: true, count: 1 });
    expect(entryOf(journal, 2)).toMatchObject({ found: false, count: 0 });
  });

  it('finds a lifted hazard', () => {
    const journal = journalOf([record(0n, 58, {}, CAST_RESULT.hazard)], NO_MUSEUM);
    expect(entryOf(journal, 58)).toMatchObject({ found: true, count: 1 });
  });

  it('finds the content of an opened container, and nothing in a closed one', () => {
    const journal = journalOf(
      [
        record(0n, 49, { opened: true, contentCode: 105 }),
        record(1n, 50, { opened: true, contentCode: TREASURE_MAP_CODE }),
        record(2n, 50),
      ],
      NO_MUSEUM,
    );
    expect(entryOf(journal, 105)).toMatchObject({ found: true, count: 1 });
    expect(entryOf(journal, TREASURE_MAP_CODE)).toMatchObject({ found: true, count: 1 });
    expect(entryOf(journal, 50)).toMatchObject({ found: true, count: 2 });
    expect(
      journal.filter((candidate) => candidate.entry.kind === 'content' && candidate.found),
    ).toHaveLength(2);
  });

  it('finds nothing in records that brought nothing up', () => {
    const journal = journalOf(
      [
        record(0n, 0, {}, CAST_RESULT.empty),
        record(1n, 0, {}, CAST_RESULT.cargoFull),
        record(2n, 0, {}, CAST_RESULT.stuckAlmost),
        record(3n, 0, {}, CAST_RESULT.stuckHeavy),
        record(4n, 0, {}, CAST_RESULT.stuckImmovable),
      ],
      NO_MUSEUM,
    );
    expect(journal.some((candidate) => candidate.found)).toBe(false);
  });

  it('marks the entries of the public museum masks as registered', () => {
    const museum = {
      itemMask: (1n << 1n) | (1n << 58n),
      contentMask: 1 << (TREASURE_MAP_CODE - 101),
    };
    const journal = journalOf([record(0n, 1)], museum);
    const registered = journal
      .filter((candidate) => candidate.registered)
      .map((candidate) => candidate.entry.code);
    expect(registered).toEqual([1, 58, TREASURE_MAP_CODE]);
  });

  it('registers nothing while the museum is unknown', () => {
    const journal = journalOf([record(0n, 1)], undefined);
    expect(journal.some((candidate) => candidate.registered)).toBe(false);
    expect(entryOf(journal, 1).found).toBe(true);
  });
});
