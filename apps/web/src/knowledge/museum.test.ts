import {
  CAST_RESULT,
  COLLECTION_SIZE,
  DIRECT_ITEMS,
  entryWordValue,
  lakebedEntryByCode,
  packOutcomeWord,
  type CastResult,
} from '@deeppull/game-data';
import { describe, expect, it } from 'vitest';

import type { OwnRecord } from '../state/record-book.ts';
import {
  catalogEntry,
  collectionCounts,
  collectionOf,
  curatorBoard,
  exhibitable,
  freshCodes,
  freshPoints,
  plaquesOf,
  progressBoard,
  tierSets,
  waitingExhibits,
  type ExhibitedFact,
  type MuseumMasks,
} from './museum.ts';

const HANDLE = `0x${'00'.repeat(32)}` as const;
const ALICE = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8';
const BOB = '0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC';
const CAROL = '0x90F79bf6EB2c4f870365E785982E1f101E93b906';

const EMPTY: MuseumMasks = { itemMask: 0n, contentMask: 0 };

const WRENCH = 16;
const TIN_COIN_BOX = 49;
const OLD_GRENADE = 58;
const COPPER_COINS = 105;

function range(first: number, last: number): number[] {
  return Array.from({ length: last - first + 1 }, (_, index) => first + index);
}

function itemMaskOf(codes: readonly number[]): bigint {
  return codes.reduce((mask, code) => mask | (1n << BigInt(code)), 0n);
}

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

/** A player whose starter car is on its second cargo: epoch 0 was sold. */
const HOLDER = { cargoEpoch: [1, 0, 0, 0] };

describe('collectionOf', () => {
  it('lists the 124 entries: items, containers, hazards, then contents (ADR 0022)', () => {
    const entries = collectionOf(EMPTY);
    expect(COLLECTION_SIZE).toBe(124);
    expect(entries.map((entry) => entry.code)).toEqual([
      ...range(1, 48),
      ...range(62, 100),
      ...range(49, 61),
      ...range(101, 124),
    ]);
    expect(entries.some((entry) => entry.registered)).toBe(false);
  });

  it('reads item code c from bit c of the item mask', () => {
    const museum = { itemMask: itemMaskOf([WRENCH, 61, 100]), contentMask: 0 };
    const registered = collectionOf(museum).filter((entry) => entry.registered);
    // Bit 100 lies past 64 bits: the mask is 128 bits wide since ADR 0022.
    expect(registered.map((entry) => entry.code)).toEqual([WRENCH, 100, 61]);
  });

  it('ignores bit 0 of the item mask: code 0 is an empty cell', () => {
    const registered = collectionOf({ itemMask: 1n, contentMask: 0 }).filter(
      (entry) => entry.registered,
    );
    expect(registered).toEqual([]);
  });

  it('reads content code c from bit c - 101 of the content mask', () => {
    const museum = { itemMask: 0n, contentMask: 1 | (1 << 23) };
    const registered = collectionOf(museum).filter((entry) => entry.registered);
    expect(registered.map((entry) => entry.code)).toEqual([101, 124]);
  });

  it('names every entry with its kind, tier, and points', () => {
    const byCode = new Map(collectionOf(EMPTY).map((entry) => [entry.code, entry]));
    expect(byCode.get(WRENCH)).toMatchObject({ name: 'Wrench', kind: 'item', tier: 1, points: 2 });
    expect(byCode.get(48)).toMatchObject({ kind: 'item', tier: 5, points: 200 });
    expect(byCode.get(TIN_COIN_BOX)).toMatchObject({
      kind: 'container',
      tier: undefined,
      points: 10,
    });
    expect(byCode.get(OLD_GRENADE)).toMatchObject({ kind: 'hazard', tier: undefined, points: 10 });
    expect(byCode.get(101)).toMatchObject({ kind: 'content', tier: 0, points: 1 });
    expect(byCode.get(124)).toMatchObject({ name: 'Ancient Gold Mask', tier: 5, points: 200 });
  });
});

describe('catalogEntry', () => {
  it('describes a lakebed code and a content code', () => {
    expect(catalogEntry(WRENCH)).toMatchObject({ name: 'Wrench', kind: 'item' });
    expect(catalogEntry(COPPER_COINS)).toMatchObject({ name: 'Copper Coins', kind: 'content' });
  });

  it('refuses a code outside the collection', () => {
    expect(() => catalogEntry(0)).toThrow(RangeError);
    expect(() => catalogEntry(125)).toThrow(RangeError);
  });
});

describe('collectionCounts', () => {
  it('counts registered entries by kind and in all', () => {
    const museum = {
      itemMask: itemMaskOf([1, 2, TIN_COIN_BOX, OLD_GRENADE]),
      contentMask: 0b101,
    };
    expect(collectionCounts(museum)).toEqual({
      registered: 6,
      total: 124,
      byKind: {
        item: { registered: 2, total: 87 },
        container: { registered: 1, total: 9 },
        hazard: { registered: 1, total: 4 },
        content: { registered: 2, total: 24 },
      },
    });
  });
});

describe('tierSets', () => {
  it('counts the direct items of each tier and completes a set with all of them', () => {
    const junk = DIRECT_ITEMS.filter((item) => item.tier === 0).map((item) => item.code);
    const sets = tierSets({ itemMask: itemMaskOf([...junk, WRENCH]), contentMask: 0 });
    expect(sets).toHaveLength(6);
    expect(sets[0]).toEqual({
      tier: 0,
      registered: junk.length,
      total: junk.length,
      bonus: 20,
      complete: true,
    });
    expect(sets[1]).toMatchObject({ tier: 1, registered: 1, bonus: 30, complete: false });
    expect(sets[5]).toMatchObject({ tier: 5, registered: 0, total: 8, bonus: 500 });
  });

  it('ignores containers, hazards, and contents', () => {
    const sets = tierSets({ itemMask: itemMaskOf([TIN_COIN_BOX, OLD_GRENADE]), contentMask: 1 });
    expect(sets.every((set) => set.registered === 0)).toBe(true);
  });
});

describe('exhibitable', () => {
  it('offers catches and lifted hazards that were never shown, newest first', () => {
    const records = [
      record(0n, WRENCH, { cargoEpoch: 1 }),
      record(1n, OLD_GRENADE, {}, CAST_RESULT.hazard),
      record(2n, 0, {}, CAST_RESULT.empty),
      record(3n, 0, {}, CAST_RESULT.stuckHeavy),
      record(4n, 0, {}, CAST_RESULT.cargoFull),
    ];
    const finds = exhibitable(records, HOLDER);
    expect(finds.map((find) => [find.record.id, find.entry.code, find.status])).toEqual([
      [1n, OLD_GRENADE, 'ready'],
      [0n, WRENCH, 'ready'],
    ]);
  });

  it('leaves out records whose reveal was requested or registered', () => {
    const records = [
      record(0n, WRENCH, { exhibitState: 1 }),
      record(1n, WRENCH, { exhibitState: 2 }),
      record(2n, WRENCH, { exhibitState: 3 }),
    ];
    expect(exhibitable(records, HOLDER)).toEqual([]);
  });

  it('asks to open a closed container of the current cargo first', () => {
    const [find] = exhibitable([record(0n, TIN_COIN_BOX, { cargoEpoch: 1 })], HOLDER);
    expect(find).toMatchObject({ status: 'openFirst', content: undefined });
  });

  it('offers a closed container that was sold: it can never be opened again', () => {
    const [find] = exhibitable([record(0n, TIN_COIN_BOX, { cargoEpoch: 0 })], HOLDER);
    expect(find).toMatchObject({ status: 'soldClosed', content: undefined });
  });

  it('offers a closed container sold on its own as sold, though its hold was not', () => {
    const sold = record(0n, TIN_COIN_BOX, { cargoEpoch: 1, sold: true });
    const [find] = exhibitable([sold], HOLDER);
    expect(find).toMatchObject({ status: 'soldClosed', content: undefined });
  });

  it('offers an opened container with its content', () => {
    const opened = record(0n, TIN_COIN_BOX, {
      cargoEpoch: 1,
      opened: true,
      contentCode: COPPER_COINS,
    });
    const [find] = exhibitable([opened], HOLDER);
    expect(find).toMatchObject({ status: 'ready', content: { code: COPPER_COINS } });
  });
});

describe('freshCodes', () => {
  const opened = record(0n, TIN_COIN_BOX, {
    cargoEpoch: 1,
    opened: true,
    contentCode: COPPER_COINS,
  });

  it('names the codes of a find that the collection does not hold yet', () => {
    const [find] = exhibitable([opened], HOLDER);
    if (find === undefined) throw new Error('No find.');
    expect(freshCodes(find, EMPTY)).toEqual([TIN_COIN_BOX, COPPER_COINS]);
    const boxKnown = { itemMask: itemMaskOf([TIN_COIN_BOX]), contentMask: 0 };
    expect(freshCodes(find, boxKnown)).toEqual([COPPER_COINS]);
    expect(freshCodes(find, { ...boxKnown, contentMask: 1 << (COPPER_COINS - 101) })).toEqual([]);
  });

  it('adds up the museum points of the new codes only', () => {
    const [find] = exhibitable([opened], HOLDER);
    if (find === undefined) throw new Error('No find.');
    const box = catalogEntry(TIN_COIN_BOX).points;
    const coins = catalogEntry(COPPER_COINS).points;
    expect(freshPoints(find, EMPTY)).toBe(box + coins);
    const boxKnown = { itemMask: itemMaskOf([TIN_COIN_BOX]), contentMask: 0 };
    expect(freshPoints(find, boxKnown)).toBe(coins);
    expect(freshPoints(find, { ...boxKnown, contentMask: 1 << (COPPER_COINS - 101) })).toBe(0);
  });
});

describe('waitingExhibits', () => {
  it('lists the records whose registration was requested and not finished', () => {
    const records = [0, 1, 2, 3].map((state) =>
      record(BigInt(state), WRENCH, { exhibitState: state }),
    );
    expect(waitingExhibits(records).map((waiting) => waiting.id)).toEqual([1n, 2n]);
  });
});

describe('curatorBoard', () => {
  function entry(player: string, order: number, points: number, pointsReachedAt: bigint) {
    return { player, order, museum: { itemMask: 0n, contentMask: 0, points, pointsReachedAt } };
  }

  it('ranks by points, then by who reached them first, then by registration', () => {
    const board = curatorBoard([
      entry(ALICE, 0, 30, 500n),
      entry(BOB, 1, 45, 900n),
      entry(CAROL, 2, 30, 400n),
      entry('0x0000000000000000000000000000000000000004', 3, 0, 0n),
      entry('0x0000000000000000000000000000000000000005', 4, 0, 0n),
    ]);
    expect(board.map((row) => [row.rank, row.order, row.points])).toEqual([
      [1, 1, 45],
      [2, 2, 30],
      [3, 0, 30],
      [4, 3, 0],
      [5, 4, 0],
    ]);
  });

  it('counts the registered entries of each player', () => {
    const [row] = curatorBoard([
      {
        player: ALICE,
        order: 0,
        museum: { itemMask: itemMaskOf([1, 2]), contentMask: 1, points: 3, pointsReachedAt: 9n },
      },
    ]);
    expect(row?.registered).toBe(3);
  });
});

describe('progressBoard', () => {
  function entry(order: number, magnetLevel: readonly number[], casts: number) {
    return { player: ALICE, order, profile: { magnetLevel, casts } };
  }

  it('ranks by the highest vehicle, then magnet levels, casts, and registration', () => {
    const board = progressBoard([
      entry(0, [3, 0, 0, 0], 400),
      entry(1, [1, 1, 0, 0], 3),
      entry(2, [2, 1, 0, 0], 3),
      entry(3, [2, 1, 0, 0], 1),
      entry(4, [2, 1, 0, 0], 9),
      entry(5, [2, 1, 0, 0], 9),
    ]);
    expect(board.map((row) => row.order)).toEqual([4, 5, 2, 3, 1, 0]);
    expect(board[0]).toMatchObject({
      rank: 1,
      vehicleClass: 2,
      magnetLevels: [2, 1, 0, 0],
      casts: 9,
    });
    // Every lake is open to everyone (ADR 0014): permits no longer rank anyone.
    expect(board[0]).not.toHaveProperty('permits');
  });

  it('reads a crane owner without a pickup as a class 4 vehicle', () => {
    const [row] = progressBoard([entry(0, [3, 0, 0, 1], 0)]);
    expect(row).toMatchObject({ vehicleClass: 4 });
  });
});

describe('plaquesOf', () => {
  function exhibited(
    player: string,
    block: bigint,
    code: number,
    contentCode: number,
    firstDiscovery: boolean,
  ): ExhibitedFact {
    return {
      player,
      recordId: block,
      code,
      contentCode,
      firstDiscovery,
      at: Number(block) * 12,
      block,
      index: 0,
    };
  }

  it('gives every code one plaque for its first finder, newest first', () => {
    const plaques = plaquesOf([
      exhibited(ALICE, 10n, WRENCH, 0, true),
      exhibited(BOB, 11n, WRENCH, 0, false),
      exhibited(BOB, 12n, TIN_COIN_BOX, COPPER_COINS, true),
      exhibited(ALICE, 13n, TIN_COIN_BOX, COPPER_COINS, false),
    ]);
    expect(plaques.map((plaque) => [plaque.code, plaque.finder, plaque.at])).toEqual([
      [TIN_COIN_BOX, BOB, 144],
      [COPPER_COINS, BOB, 144],
      [WRENCH, ALICE, 120],
    ]);
    expect(plaques[2]).toMatchObject({ name: 'Wrench', tier: 1 });
  });

  it('plaques only the codes that were new to the season', () => {
    const plaques = plaquesOf([
      exhibited(ALICE, 10n, TIN_COIN_BOX, 0, true),
      exhibited(BOB, 11n, TIN_COIN_BOX, COPPER_COINS, true),
    ]);
    expect(plaques.map((plaque) => [plaque.code, plaque.finder])).toEqual([
      [COPPER_COINS, BOB],
      [TIN_COIN_BOX, ALICE],
    ]);
  });

  it('replays the events in chain order and skips records that held nothing', () => {
    const plaques = plaquesOf([
      exhibited(BOB, 20n, TIN_COIN_BOX, 0, true),
      exhibited(CAROL, 15n, 0, 0, false),
      exhibited(ALICE, 12n, WRENCH, 0, true),
      { ...exhibited(CAROL, 12n, WRENCH, 0, true), index: 1 },
    ]);
    expect(plaques.map((plaque) => [plaque.code, plaque.finder])).toEqual([
      [TIN_COIN_BOX, BOB],
      [WRENCH, ALICE],
    ]);
  });
});
