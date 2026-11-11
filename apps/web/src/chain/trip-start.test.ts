import { describe, expect, it } from 'vitest';

import type { BlockRange } from './event-log.ts';
import {
  findTripStart,
  recentTripBlocks,
  searchRanges,
  type TowLog,
  type TravelLog,
  type TripEventReader,
} from './trip-start.ts';

function traveled(blockNumber: bigint, from: number, to: number, arrivalTime: number): TravelLog {
  return { blockNumber, logIndex: 0, from, to, arrivalTime: BigInt(arrivalTime) };
}

/** A reader over fixed events that records the ranges it was asked for. */
function readerOf(travels: readonly TravelLog[], tows: readonly TowLog[]) {
  const asked: BlockRange[] = [];
  const within = (range: BlockRange) => (log: { blockNumber: bigint }) =>
    log.blockNumber >= range.fromBlock && log.blockNumber <= range.toBlock;
  const reader: TripEventReader = {
    traveled: (range) => {
      asked.push(range);
      return Promise.resolve(travels.filter(within(range)));
    },
    towed: (range) => Promise.resolve(tows.filter(within(range))),
  };
  return { reader, asked };
}

describe('searchRanges', () => {
  it('reads the recent window first, then older chunks back to the deployment', () => {
    expect(searchRanges(1_000n, 100n, 21n, 300n)).toEqual([
      { fromBlock: 980n, toBlock: 1_000n },
      { fromBlock: 680n, toBlock: 979n },
      { fromBlock: 380n, toBlock: 679n },
      { fromBlock: 100n, toBlock: 379n },
    ]);
  });

  it('reads everything older at once on a node without a range limit', () => {
    expect(searchRanges(1_000n, 0n, 230n, undefined)).toEqual([
      { fromBlock: 771n, toBlock: 1_000n },
      { fromBlock: 0n, toBlock: 770n },
    ]);
  });

  it('stays within the deployment', () => {
    expect(searchRanges(110n, 100n, 21n, 300n)).toEqual([{ fromBlock: 100n, toBlock: 110n }]);
    expect(searchRanges(50n, 100n, 21n, 300n)).toEqual([]);
  });

  it('covers the longest trip in blocks of the shortest block time', () => {
    // A tow from Quarry Lake takes 224 seconds: 19 Sepolia blocks of 12 seconds, plus 2.
    expect(recentTripBlocks(12)).toBe(21n);
    expect(recentTripBlocks(1)).toBe(226n);
  });
});

describe('findTripStart', () => {
  const ranges = searchRanges(1_000n, 0n, 21n, 300n);

  it('finds a drive by its arrival time in the recent window', async () => {
    const { reader, asked } = readerOf(
      [traveled(500n, 0, 2, 5_000), traveled(995n, 2, 4, 9_180)],
      [],
    );
    await expect(findTripStart(reader, { to: 4, arrivalTime: 9_180 }, ranges)).resolves.toEqual({
      to: 4,
      arrivalTime: 9_180,
      from: 2,
      tow: false,
    });
    expect(asked).toHaveLength(1);
  });

  it('finds the lake of a tow in the last trip before it, however old', async () => {
    const { reader } = readerOf(
      [traveled(200n, 0, 3, 3_054)],
      [{ blockNumber: 990n, logIndex: 1 }],
    );
    await expect(findTripStart(reader, { to: 0, arrivalTime: 9_000 }, ranges)).resolves.toEqual({
      to: 0,
      arrivalTime: 9_000,
      from: 3,
      tow: true,
    });
  });

  it('does not take an old tow for the trip under way', async () => {
    const { reader } = readerOf(
      [traveled(985n, 0, 1, 8_900)],
      [{ blockNumber: 982n, logIndex: 0 }],
    );
    await expect(findTripStart(reader, { to: 0, arrivalTime: 9_000 }, ranges)).resolves.toBe(
      undefined,
    );
  });

  it('finds nothing when the events of the trip are not there yet', async () => {
    const { reader } = readerOf([traveled(500n, 0, 2, 5_000)], []);
    await expect(findTripStart(reader, { to: 1, arrivalTime: 9_036 }, ranges)).resolves.toBe(
      undefined,
    );
    await expect(findTripStart(reader, { to: 0, arrivalTime: 9_036 }, ranges)).resolves.toBe(
      undefined,
    );
    await expect(findTripStart(reader, { to: 0, arrivalTime: 9_036 }, [])).resolves.toBe(undefined);
  });
});
