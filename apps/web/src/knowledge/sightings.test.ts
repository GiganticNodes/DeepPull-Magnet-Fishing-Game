import { CAST_RESULT, type CastResult } from '@deeppull/game-data';
import { describe, expect, it } from 'vitest';

import {
  RIPPLE_CANDIDATES,
  UNREAD_TIME,
  castAfter,
  castSince,
  castsToTime,
  clearingCasts,
  timedSightings,
  unrecordedCasts,
  type CastLog,
  type CastSighting,
} from './sightings.ts';

const ME = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8';
const RIVAL = '0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC';

function castLog(cell: number, block: bigint, player = RIVAL): CastLog {
  return { lakeId: 4, cell, player, block };
}

describe('castSince and castAfter', () => {
  const casts: CastSighting[] = [{ lakeId: 4, cell: 9, at: 1_000, player: RIVAL }];

  it('counts a cast in the same second for staleness, and not for castAfter', () => {
    expect(castSince(casts, 4, 9, 1_000)).toBe(true);
    expect(castAfter(casts, 4, 9, 1_000)).toBe(false);
  });

  it('ignores other cells, other lakes, and earlier casts', () => {
    expect(castSince(casts, 4, 10, 900)).toBe(false);
    expect(castSince(casts, 3, 9, 900)).toBe(false);
    expect(castSince(casts, 4, 9, 1_001)).toBe(false);
  });
});

describe('castsToTime', () => {
  it('keeps the newest cast of every cell and drops the older ones', () => {
    const casts = [castLog(5, 10n), castLog(5, 20n), castLog(6, 15n)];
    // With few casts every one is also a ripple candidate, so the test asks a busy lake.
    const busy = [
      ...casts,
      ...Array.from({ length: RIPPLE_CANDIDATES }, (_, index) => castLog(7, 100n + BigInt(index))),
    ];
    const picked = castsToTime(busy, ME).map((cast) => [cast.cell, cast.block]);
    expect(picked).toContainEqual([5, 20n]);
    expect(picked).toContainEqual([6, 15n]);
    expect(picked).not.toContainEqual([5, 10n]);
  });

  it('keeps the newest casts of other anglers for the ripples, not the own ones', () => {
    const own = Array.from({ length: 30 }, (_, index) => castLog(1, BigInt(index), ME));
    const foreign = Array.from({ length: 30 }, (_, index) =>
      castLog(2, 100n + BigInt(index), RIVAL),
    );
    const picked = castsToTime([...own, ...foreign], ME);
    const foreignPicked = picked.filter((cast) => cast.player === RIVAL);
    expect(new Set(foreignPicked.map((cast) => cast.block))).toEqual(
      new Set(Array.from({ length: RIPPLE_CANDIDATES }, (_, index) => 106n + BigInt(index))),
    );
    // The own casts only count once: the newest at their cell.
    expect(picked.filter((cast) => cast.player === ME)).toEqual([castLog(1, 29n, ME)]);
  });

  it('keeps the newest foreign cast of a cell behind a newer own one', () => {
    const picked = castsToTime([castLog(5, 10n), castLog(5, 20n, ME)], ME);
    expect(picked).toContainEqual(castLog(5, 10n));
    expect(picked).toContainEqual(castLog(5, 20n, ME));
  });

  it('picks every cast once even when it is both the newest of its cell and a ripple', () => {
    const picked = castsToTime([castLog(3, 1n), castLog(4, 2n)], ME);
    expect(picked).toHaveLength(2);
  });
});

describe('timedSightings', () => {
  it('gives the read block times and the unread time to the rest', () => {
    const sightings = timedSightings([castLog(3, 1n), castLog(4, 2n)], ME, new Map([[1n, 500]]));
    expect(sightings).toEqual([
      { lakeId: 4, cell: 3, player: RIVAL, at: 500 },
      { lakeId: 4, cell: 4, player: RIVAL, at: UNREAD_TIME },
    ]);
  });

  it('makes knowledge stale while the time of a newer cast is still unread', () => {
    const sightings = timedSightings([castLog(3, 9n)], ME, new Map());
    expect(castSince(sightings, 4, 3, 1_000)).toBe(true);
  });
});

describe('own casts and their cells (ADR 0015)', () => {
  const own = (cell: number, timestamp: number, result: CastResult, hooked: boolean) => ({
    lakeId: 4,
    cell,
    timestamp,
    result,
    hooked,
  });

  it('counts an own cast as a change only when it hooked the object and took it away', () => {
    const records = [
      own(1, 100, CAST_RESULT.caught, true),
      own(2, 110, CAST_RESULT.caught, false),
      own(3, 120, CAST_RESULT.stuckHeavy, true),
      own(4, 130, CAST_RESULT.empty, true),
      own(5, 140, CAST_RESULT.hazard, true),
      own(6, 150, CAST_RESULT.cargoFull, true),
    ];
    expect(clearingCasts(records, ME).map((cast) => cast.cell)).toEqual([1, 4, 5]);
    expect(clearingCasts(records, ME)[0]).toEqual({ lakeId: 4, cell: 1, at: 100, player: ME });
  });

  it('drops own sightings the record book holds, and keeps the others', () => {
    const records = [own(2, 110, CAST_RESULT.caught, false)];
    const sightings: CastSighting[] = [
      { lakeId: 4, cell: 2, at: 110, player: ME.toLowerCase() },
      { lakeId: 4, cell: 2, at: 200, player: ME },
      { lakeId: 4, cell: 2, at: 110, player: RIVAL },
    ];
    expect(unrecordedCasts(sightings, records, ME)).toEqual(sightings.slice(1));
  });
});
