import { describe, expect, it } from 'vitest';

import { runIndexer, type IndexedGameConfig } from '../supabase/functions/index-events/indexer.ts';
import { SpanGovernor } from '../supabase/functions/index-events/log-pages.ts';
import { FakeChain, FakeStore } from './fakes.ts';
import { LIVE_GAME, PLAYER, SHOWCASE_GAME, encodeLog } from './fixtures.ts';

const CHAIN = 11155111;
const GAMES: IndexedGameConfig[] = [
  { season: 'live', chainId: CHAIN, game: LIVE_GAME, deployBlock: 1_000 },
  { season: 'showcase', chainId: CHAIN, game: SHOWCASE_GAME, deployBlock: 1_000 },
];

function clock() {
  let time = 0;
  return {
    now: () => time,
    sleep: (ms: number) => {
      time += ms;
      return Promise.resolve();
    },
    advance: (ms: number) => {
      time += ms;
    },
  };
}

function registered(game: string, blockNumber: bigint, logIndex = 0) {
  return encodeLog(
    'PlayerRegistered',
    { player: PLAYER, sessionKey: PLAYER },
    { address: game, blockNumber, logIndex },
  );
}

describe('runIndexer', () => {
  it('creates missing cursors at the deployment block and indexes up to the head minus the confirmations', async () => {
    const chain = new FakeChain(1_050n, [
      registered(LIVE_GAME, 1_000n),
      registered(SHOWCASE_GAME, 1_020n),
      registered(LIVE_GAME, 1_048n, 3),
      // Inside the confirmation window: left for the next run.
      registered(LIVE_GAME, 1_049n),
    ]);
    const store = new FakeStore();
    const time = clock();
    const result = await runIndexer({
      games: GAMES,
      chain,
      store,
      governor: new SpanGovernor({ initial: 10n, max: undefined }),
      budgetMs: 10_000,
      confirmations: 2n,
      ...time,
    });

    expect(result.target).toBe('1048');
    expect(result.caughtUp).toBe(true);
    expect(store.cursors.get(LIVE_GAME)).toEqual({ fromBlock: 1_000n, lastBlock: 1_048n });
    expect(store.cursors.get(SHOWCASE_GAME)).toEqual({ fromBlock: 1_000n, lastBlock: 1_048n });
    expect([...store.rows.keys()].sort()).toEqual([
      `${LIVE_GAME}:1000:0`,
      `${LIVE_GAME}:1048:3`,
      `${SHOWCASE_GAME}:1020:0`,
    ]);
    // Games at the same block share every request.
    expect(chain.requests.every((request) => request.addresses.length === 2)).toBe(true);
    // Block times are read once per block that has logs, when the log does not carry one.
    expect(chain.timeRequests.sort()).toEqual([1_000n, 1_020n, 1_048n]);
    expect(result.games.map((game) => game.events)).toEqual([2, 1]);
  });

  it('writes rows before the cursor that covers them', async () => {
    const chain = new FakeChain(1_030n, [registered(LIVE_GAME, 1_005n)]);
    const store = new FakeStore();
    await runIndexer({
      games: GAMES.slice(0, 1),
      chain,
      store,
      governor: new SpanGovernor({ initial: 100n, max: undefined }),
      budgetMs: 10_000,
      confirmations: 0n,
      ...clock(),
    });
    expect(store.log).toEqual([`create ${LIVE_GAME}`, 'rows 1', `cursor ${LIVE_GAME} 1030`]);
  });

  it('lets a lagging game catch up alone until it meets the others', async () => {
    const chain = new FakeChain(1_100n, []);
    const store = new FakeStore();
    store.cursors.set(LIVE_GAME, { fromBlock: 1_000n, lastBlock: 1_009n });
    store.cursors.set(SHOWCASE_GAME, { fromBlock: 1_000n, lastBlock: 1_049n });
    await runIndexer({
      games: GAMES,
      chain,
      store,
      governor: new SpanGovernor({ initial: 1_000n, max: undefined }),
      budgetMs: 10_000,
      confirmations: 0n,
      ...clock(),
    });
    expect(chain.requests).toEqual([
      { addresses: [LIVE_GAME], fromBlock: 1_010n, toBlock: 1_049n },
      { addresses: [LIVE_GAME, SHOWCASE_GAME], fromBlock: 1_050n, toBlock: 1_100n },
    ]);
  });

  it('shrinks the page on a range refusal and keeps the learned size', async () => {
    const chain = new FakeChain(1_100n, [], 10n);
    const store = new FakeStore();
    const governor = new SpanGovernor({ initial: 40n, max: undefined });
    const result = await runIndexer({
      games: GAMES.slice(0, 1),
      chain,
      store,
      governor,
      budgetMs: 10_000,
      confirmations: 0n,
      ...clock(),
    });
    expect(result.caughtUp).toBe(true);
    expect(governor.cap).toBe(10n);
    const answered = chain.requests.filter((request) => request.toBlock - request.fromBlock < 10n);
    expect(answered).toHaveLength(11);
  });

  it('stops at the time budget and keeps what it read', async () => {
    const chain = new FakeChain(2_000n, [registered(LIVE_GAME, 1_001n)]);
    const store = new FakeStore();
    const time = clock();
    const slowChain = {
      head: () => chain.head(),
      blockTime: (block: bigint) => chain.blockTime(block),
      logs: (addresses: readonly string[], from: bigint, to: bigint) => {
        time.advance(400);
        return chain.logs(addresses, from, to);
      },
    };
    const result = await runIndexer({
      games: GAMES.slice(0, 1),
      chain: slowChain,
      store,
      governor: new SpanGovernor({ initial: 10n, max: 10n }),
      budgetMs: 1_000,
      confirmations: 0n,
      ...time,
    });
    expect(result.caughtUp).toBe(false);
    expect(result.pages).toBe(3);
    expect(store.cursors.get(LIVE_GAME)?.lastBlock).toBe(1_029n);
    expect(store.rows.size).toBe(1);
  });

  it('tries other errors again after a pause, then fails without moving past unread blocks', async () => {
    const chain = new FakeChain(1_020n, []);
    chain.failuresLeft = 1;
    const store = new FakeStore();
    const ok = await runIndexer({
      games: GAMES.slice(0, 1),
      chain,
      store,
      governor: new SpanGovernor({ initial: 100n, max: undefined }),
      budgetMs: 10_000,
      confirmations: 0n,
      ...clock(),
    });
    expect(ok.caughtUp).toBe(true);

    const failing = new FakeChain(1_040n, []);
    failing.failuresLeft = 10;
    await expect(
      runIndexer({
        games: GAMES.slice(0, 1),
        chain: failing,
        store,
        governor: new SpanGovernor({ initial: 100n, max: undefined }),
        budgetMs: 10_000,
        confirmations: 0n,
        ...clock(),
      }),
    ).rejects.toThrow(/HTTP request failed/);
    expect(store.cursors.get(LIVE_GAME)?.lastBlock).toBe(1_020n);
  });

  it('uses the block timestamp a log carries', async () => {
    const log = encodeLog(
      'Towed',
      { player: PLAYER, vehicleClass: 1 },
      { address: LIVE_GAME, blockNumber: 1_001n, time: 1_797_206_400n },
    );
    const chain = new FakeChain(1_001n, [log]);
    const store = new FakeStore();
    await runIndexer({
      games: GAMES.slice(0, 1),
      chain,
      store,
      governor: new SpanGovernor({ initial: 10n, max: undefined }),
      budgetMs: 10_000,
      confirmations: 0n,
      ...clock(),
    });
    expect(chain.timeRequests).toEqual([]);
    expect([...store.rows.values()][0]?.block_time).toBe('2026-12-14T00:00:00.000Z');
  });
});
