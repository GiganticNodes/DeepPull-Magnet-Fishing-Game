import { QueryClient } from '@tanstack/react-query';
import { describe, expect, it, vi } from 'vitest';

import type { Game } from '../app/GameContext.tsx';
import {
  blockTime,
  eventsOf,
  gameIndex,
  indexedGameLogs,
  matchesArgs,
  seedFromIndex,
  type GameLog,
} from './event-log.ts';
import type { EventIndex, IndexedLog } from './indexed-events.ts';

// No Supabase project in these tests: the index must stay out of the way.
vi.mock('../cloud/client.ts', () => ({ cloudClient: () => undefined }));

const ME = '0x00000000000000000000000000000000000000Aa';
const YOU = '0x00000000000000000000000000000000000000bb';

/** A decoded log of the scan, with only the fields the filter reads. */
function log(eventName: string, args: Record<string, unknown>, blockNumber: bigint) {
  return { eventName, args, blockNumber } as unknown as GameLog<'Cast'>;
}

describe('matchesArgs', () => {
  it('compares addresses without their letter case', () => {
    expect(matchesArgs({ args: { player: ME.toLowerCase() } }, { player: ME })).toBe(true);
    expect(matchesArgs({ args: { player: YOU } }, { player: ME })).toBe(false);
  });

  it('takes a list as any of its values, and an undefined argument as anything', () => {
    expect(matchesArgs({ args: { player: YOU } }, { player: [ME, YOU] })).toBe(true);
    expect(matchesArgs({ args: { player: YOU } }, { player: undefined })).toBe(true);
    expect(matchesArgs({ args: { player: YOU } }, undefined)).toBe(true);
  });

  it('compares numbers and bigints by value', () => {
    expect(matchesArgs({ args: { recordId: 7n } }, { recordId: 7n })).toBe(true);
    expect(matchesArgs({ args: { lakeId: 3 } }, { lakeId: 3 })).toBe(true);
    expect(matchesArgs({ args: { lakeId: 3 } }, { lakeId: 4 })).toBe(false);
  });
});

describe('eventsOf', () => {
  it('keeps the logs of one event, its arguments, and the blocks from `fromBlock` on', () => {
    const scan = [
      log('Cast', { player: ME }, 10n),
      log('Traveled', { player: ME }, 11n),
      log('Cast', { player: YOU }, 12n),
      log('Cast', { player: ME }, 13n),
    ];
    expect(eventsOf(scan, 'Cast', { player: ME }, 0n).map((entry) => entry.blockNumber)).toEqual([
      10n,
      13n,
    ]);
    expect(eventsOf(scan, 'Cast', undefined, 12n).map((entry) => entry.blockNumber)).toEqual([
      12n,
      13n,
    ]);
  });
});

const CHAIN_ID = 11155111;

function indexed(blockNumber: bigint, logIndex: number, time: number): IndexedLog {
  return {
    address: '0x3bC724eFab80C13BeFDF5A425cA20c4d54B42350',
    blockNumber,
    logIndex,
    transactionHash: `0x${'1'.repeat(64)}`,
    eventName: 'Exhibited',
    args: { player: ME, recordId: 4n, code: 12, contentCode: 0, points: 30, firstDiscovery: true },
    time,
  };
}

/** An index that covers blocks up to `lastBlock` and serves `logs`. */
function fakeIndex(lastBlock: bigint | undefined, logs: readonly IndexedLog[]) {
  const read = vi.fn((range: { fromBlock: bigint; toBlock: bigint }) =>
    Promise.resolve(
      logs.filter(
        (entry) => entry.blockNumber >= range.fromBlock && entry.blockNumber <= range.toBlock,
      ),
    ),
  );
  const index: EventIndex = {
    coverage: () =>
      Promise.resolve(
        lastBlock === undefined ? undefined : { fromBlock: 100n, toBlock: lastBlock },
      ),
    read,
  };
  return { index, read };
}

describe('indexedGameLogs', () => {
  it('gives the shape of a chain log and keeps the block time for later', async () => {
    const [log] = indexedGameLogs(CHAIN_ID, [indexed(777_001n, 2, 1_800_000_123)]);
    expect(log).toEqual({
      address: '0x3bC724eFab80C13BeFDF5A425cA20c4d54B42350',
      blockNumber: 777_001n,
      logIndex: 2,
      transactionHash: `0x${'1'.repeat(64)}`,
      eventName: 'Exhibited',
      args: {
        player: ME,
        recordId: 4n,
        code: 12,
        contentCode: 0,
        points: 30,
        firstDiscovery: true,
      },
    });
    const getBlock = vi.fn();
    const game = {
      client: { publicClient: { getBlock } },
      instance: { chainId: CHAIN_ID },
    } as unknown as Pick<Game, 'client' | 'instance'>;
    // The block time comes from the index: the chain is not asked.
    await expect(blockTime(game, new QueryClient(), 777_001n)).resolves.toBe(1_800_000_123);
    expect(getBlock).not.toHaveBeenCalled();
  });
});

describe('seedFromIndex', () => {
  it('serves the covered part of the range', async () => {
    const { index, read } = fakeIndex(150n, [
      indexed(120n, 0, 1),
      indexed(150n, 1, 2),
      indexed(160n, 0, 3),
    ]);
    const seeded = await seedFromIndex(index, CHAIN_ID, { fromBlock: 100n, toBlock: 196n });
    expect(read).toHaveBeenCalledWith({ fromBlock: 100n, toBlock: 150n });
    expect(seeded?.toBlock).toBe(150n);
    expect(seeded?.logs.map((entry) => entry.blockNumber)).toEqual([120n, 150n]);
  });

  it('clips to the range asked for when the index is ahead of it', async () => {
    const { index, read } = fakeIndex(500n, []);
    const seeded = await seedFromIndex(index, CHAIN_ID, { fromBlock: 200n, toBlock: 300n });
    expect(read).toHaveBeenCalledWith({ fromBlock: 200n, toBlock: 300n });
    expect(seeded?.toBlock).toBe(300n);
  });

  it('serves nothing without a usable cursor or when the range is past the index', async () => {
    const none = fakeIndex(undefined, []);
    await expect(
      seedFromIndex(none.index, CHAIN_ID, { fromBlock: 100n, toBlock: 196n }),
    ).resolves.toBeUndefined();
    const behind = fakeIndex(150n, []);
    await expect(
      seedFromIndex(behind.index, CHAIN_ID, { fromBlock: 151n, toBlock: 196n }),
    ).resolves.toBeUndefined();
    expect(none.read).not.toHaveBeenCalled();
    expect(behind.read).not.toHaveBeenCalled();
  });

  it('passes a failure on, so the scan reads the chain', async () => {
    const index: EventIndex = {
      coverage: () => Promise.reject(new Error('timeout')),
      read: vi.fn(),
    };
    await expect(
      seedFromIndex(index, CHAIN_ID, { fromBlock: 100n, toBlock: 196n }),
    ).rejects.toThrow('timeout');
  });
});

describe('gameIndex', () => {
  it('is undefined without a Supabase project', () => {
    const game = { client: {}, instance: { chainId: CHAIN_ID } } as unknown as Pick<
      Game,
      'client' | 'instance'
    >;
    expect(gameIndex(game)).toBeUndefined();
  });
});
