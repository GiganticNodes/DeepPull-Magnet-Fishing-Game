import { TREASURE_MAP_CODE } from '@deeppull/game-data';
import { describe, expect, it } from 'vitest';

import type { CastSighting } from './sightings.ts';
import { replayTreasure, type MapEvent } from './treasure.ts';

const ME = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8';

const opened = (block: bigint, recordId: bigint): MapEvent => ({
  kind: 'opened',
  block,
  index: 0,
  recordId,
});

const used = (block: bigint, cell: number, at: number): MapEvent => ({
  kind: 'used',
  block,
  index: 0,
  at,
  lakeId: 2,
  cell,
});

/** Record 3 held a Torn Treasure Map, record 4 a coin. */
const contentOf = (recordId: bigint): number | undefined =>
  recordId === 3n ? TREASURE_MAP_CODE : recordId === 4n ? 105 : undefined;

describe('replayTreasure', () => {
  it('marks the cell of a map call when a map was there to spend', () => {
    const replay = replayTreasure([opened(10n, 3n), used(20n, 40, 2_000)], contentOf, 0n, []);
    expect(replay).toEqual({ cells: [{ lakeId: 2, cell: 40, at: 2_000 }], consistent: true });
  });

  it('marks nothing for a map call without a map', () => {
    const replay = replayTreasure([opened(10n, 4n), used(20n, 40, 2_000)], contentOf, 0n, []);
    expect(replay).toEqual({ cells: [], consistent: true });
  });

  it('replays in chain order, whatever the order of the input', () => {
    const replay = replayTreasure([used(20n, 40, 2_000), opened(10n, 3n)], contentOf, 0n, []);
    expect(replay.cells).toHaveLength(1);
  });

  it('shows no mark when the replay disagrees with the decrypted counter', () => {
    const replay = replayTreasure([opened(10n, 3n), used(20n, 40, 2_000)], contentOf, 1n, []);
    expect(replay).toEqual({ cells: [], consistent: false });
  });

  it('ends a mark when the player cast at the cell afterwards', () => {
    const casts: CastSighting[] = [{ lakeId: 2, cell: 40, at: 2_100, player: ME }];
    const replay = replayTreasure([opened(10n, 3n), used(20n, 40, 2_000)], contentOf, 0n, casts);
    expect(replay.cells).toEqual([]);
  });
});
