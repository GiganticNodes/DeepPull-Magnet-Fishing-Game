import { CAST_RESULT, type CastResult } from '@deeppull/game-data';
import { describe, expect, it } from 'vitest';

import type { OwnRecord } from '../state/record-book.ts';
import type { CastSighting } from './sightings.ts';
import { stuckCells } from './stuck.ts';

const HANDLE = `0x${'00'.repeat(32)}` as const;

/** A cast record of the player at the Village Pond unless told otherwise. */
function ownRecord(
  id: bigint,
  cell: number,
  result: CastResult,
  overrides: Partial<OwnRecord> = {},
): OwnRecord {
  return {
    id,
    lakeId: 1,
    cell,
    toolClass: 1,
    vehicleClass: 1,
    capacityGrams: 2_000,
    cargoEpoch: 0,
    timestamp: 1_000 + Number(id) * 30,
    opened: false,
    exhibitState: 0,
    sold: false,
    result,
    hooked: true,
    outcome: 0n,
    contentCode: 0,
    handles: { outcome: HANDLE, contentCode: HANDLE },
    ...overrides,
  };
}

function sighting(cell: number, at: number, lakeId = 4): CastSighting {
  return { lakeId, cell, at, player: '0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC' };
}

describe('stuckCells', () => {
  it('keeps a stuck result with the weight bound of its magnet', () => {
    const stuck = stuckCells([ownRecord(0n, 7, CAST_RESULT.stuckAlmost)], 1, 2_000, []);
    expect(stuck.get(7)).toEqual({
      strain: 'almost',
      bound: { aboveGrams: 2_000, atMostGrams: 4_000 },
      liftable: false,
      stale: false,
      at: 1_000,
    });
  });

  it('calls an Almost at 2 kg liftable with a 5 kg magnet and not with a 3.5 kg one', () => {
    const records = [ownRecord(0n, 7, CAST_RESULT.stuckAlmost)];
    expect(stuckCells(records, 1, 5_000, []).get(7)?.liftable).toBe(true);
    expect(stuckCells(records, 1, 3_500, []).get(7)?.liftable).toBe(false);
  });

  it('never calls an Immovable object liftable: it has no upper bound', () => {
    const records = [ownRecord(0n, 7, CAST_RESULT.stuckImmovable)];
    expect(stuckCells(records, 1, 1_500_000, []).get(7)?.liftable).toBe(false);
  });

  it('forgets the object once a later own cast at the cell brought something else', () => {
    const records = [
      ownRecord(0n, 7, CAST_RESULT.stuckHeavy),
      ownRecord(1n, 7, CAST_RESULT.caught, { capacityGrams: 25_000 }),
    ];
    expect(stuckCells(records, 1, 25_000, []).has(7)).toBe(false);
  });

  it('keeps the object through later drifters: they say nothing about the cell (ADR 0015)', () => {
    const records = [
      ownRecord(0n, 7, CAST_RESULT.stuckHeavy),
      ownRecord(1n, 7, CAST_RESULT.caught, { hooked: false }),
      ownRecord(2n, 7, CAST_RESULT.empty, { hooked: false }),
    ];
    expect(stuckCells(records, 1, 2_000, []).get(7)).toMatchObject({ strain: 'heavy', at: 1_000 });
  });

  it('never marks a cell stuck for a drifter that stuck on the magnet', () => {
    const records = [ownRecord(0n, 7, CAST_RESULT.stuckAlmost, { hooked: false })];
    expect(stuckCells(records, 1, 2_000, []).has(7)).toBe(false);
  });

  it('keeps the lakes apart', () => {
    const records = [ownRecord(0n, 7, CAST_RESULT.stuckHeavy, { lakeId: 2 })];
    expect(stuckCells(records, 1, 2_000, []).size).toBe(0);
    expect(stuckCells(records, 2, 2_000, []).size).toBe(1);
  });

  it('turns stale on the shared lake when another angler cast at the cell afterwards', () => {
    const records = [ownRecord(0n, 7, CAST_RESULT.stuckHeavy, { lakeId: 4 })];
    expect(stuckCells(records, 4, 2_000, [sighting(7, 999)]).get(7)?.stale).toBe(false);
    expect(stuckCells(records, 4, 2_000, [sighting(8, 1_200)]).get(7)?.stale).toBe(false);
    expect(stuckCells(records, 4, 2_000, [sighting(7, 1_200)]).get(7)?.stale).toBe(true);
  });

  it('turns stale for a cast in the same second: block times cannot order the two', () => {
    const records = [ownRecord(0n, 7, CAST_RESULT.stuckHeavy, { lakeId: 4 })];
    expect(stuckCells(records, 4, 2_000, [sighting(7, 1_000)]).get(7)?.stale).toBe(true);
  });

  it('turns stale once the player used a treasure map at the cell', () => {
    const records = [ownRecord(0n, 7, CAST_RESULT.stuckHeavy)];
    const mapUse = {
      ...sighting(7, 1_100, 1),
      player: '0x70997970C51812dc3A010C7d01b50e0d17dc79C8',
    };
    expect(stuckCells(records, 1, 2_000, [mapUse]).get(7)?.stale).toBe(true);
  });
});
