import { beforeEach, describe, expect, it } from 'vitest';

import { playerScope } from './player-store.ts';
import {
  toOwnRecord,
  useRecordBookStore,
  type OwnRecord,
  type OwnScan,
  type RawRecord,
} from './record-book.ts';

const GAME = '0x5FbDB2315678afecb367f032d93F642f64180aa3';
const ALICE = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8';
const BOB = '0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC';
const HANDLE = `0x${'01'.repeat(32)}` as const;

const RAW: RawRecord = {
  lakeId: 1,
  cellIndex: 17,
  toolClass: 1,
  vehicleClass: 1,
  capacityGrams: 2_000,
  cargoEpoch: 0,
  timestamp: 1_794_378_514n,
  opened: false,
  exhibitState: 0,
  sold: false,
  bombKit: false,
  result: HANDLE,
  outcome: HANDLE,
  contentCode: `0x${'00'.repeat(32)}`,
};

function record(id: bigint, result = 0n): OwnRecord {
  return toOwnRecord(id, RAW, { result, outcome: 0n, contentCode: 0n });
}

function scan(id: bigint): OwnScan {
  return { id, lakeId: 1, centerCell: 13, radius: 1, timestamp: 1_000, signals: [0, 1, 2, 0] };
}

beforeEach(() => {
  useRecordBookStore.getState().leave();
});

describe('toOwnRecord', () => {
  it('joins the public fields and the decrypted ones', () => {
    const own = toOwnRecord(4n, RAW, { result: 1n, outcome: 12_850n, contentCode: 0n });
    expect(own).toMatchObject({
      id: 4n,
      lakeId: 1,
      cell: 17,
      capacityGrams: 2_000,
      timestamp: 1_794_378_514,
      result: 1,
      hooked: false,
      outcome: 12_850n,
      contentCode: 0,
      handles: { outcome: HANDLE },
    });
  });

  it('splits the hooked flag off the result code (ADR 0015)', () => {
    const own = toOwnRecord(4n, RAW, { result: 13n, outcome: 0n, contentCode: 0n });
    expect(own).toMatchObject({ result: 5, hooked: true });
  });

  it('refuses a record that names no valid result, lake, or tool, without its values', () => {
    for (const result of [7n, 15n, 16n]) {
      expect(() => toOwnRecord(4n, RAW, { result, outcome: 0n, contentCode: 0n })).toThrow(
        'Record 4 holds no valid result.',
      );
    }
    expect(() =>
      toOwnRecord(5n, { ...RAW, lakeId: 7 }, { result: 0n, outcome: 0n, contentCode: 0n }),
    ).toThrow('Record 5 names no lake.');
    expect(() =>
      toOwnRecord(6n, { ...RAW, toolClass: 0 }, { result: 0n, outcome: 0n, contentCode: 0n }),
    ).toThrow('Record 6 names no tool or vehicle class.');
  });
});

describe('record book store', () => {
  it('places records and scans at the index of their id and replaces them by id', () => {
    const store = useRecordBookStore.getState();
    store.enter(playerScope(31_337, GAME, ALICE));
    store.putRecords([record(0n), record(1n)]);
    useRecordBookStore.getState().putRecords([record(1n, 2n), record(2n)]);
    useRecordBookStore.getState().putScans([scan(0n)]);
    const state = useRecordBookStore.getState();
    expect(state.records.map((entry) => [entry.id, entry.result])).toEqual([
      [0n, 0],
      [1n, 2],
      [2n, 0],
    ]);
    expect(state.scans).toHaveLength(1);
  });

  it('starts empty and not ready for another player', () => {
    const store = useRecordBookStore.getState();
    store.enter(playerScope(31_337, GAME, ALICE));
    store.putRecords([record(0n)]);
    useRecordBookStore.getState().setMapCount(2n);
    useRecordBookStore.getState().markReady();
    useRecordBookStore.getState().enter(playerScope(31_337, GAME, BOB));
    const state = useRecordBookStore.getState();
    expect(state.records).toEqual([]);
    expect(state.mapCount).toBeUndefined();
    expect(state.ready).toBe(false);
  });

  it('keeps the book when the same player enters again', () => {
    const store = useRecordBookStore.getState();
    store.enter(playerScope(31_337, GAME, ALICE));
    store.putRecords([record(0n)]);
    useRecordBookStore.getState().enter(playerScope(31_337, GAME, ALICE.toLowerCase()));
    expect(useRecordBookStore.getState().records).toHaveLength(1);
  });
});
