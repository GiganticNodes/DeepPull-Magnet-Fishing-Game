import type { ChainSource } from './chain.ts';
import { decodeGameLog, eventRow, type GameEventRow, type RawLog } from './events.ts';
import {
  DEFAULT_PAGE_RETRY,
  isRangeLimitError,
  retryDelay,
  suggestedSpan,
  type PageRetry,
  type SpanGovernor,
} from './log-pages.ts';
import type { IndexStore } from './store.ts';

/**
 * One bounded run of the indexer (docs/adr/0024-hybrid-supabase.md): reads the logs of every
 * season game from its cursor towards the chain head, writes `game_events`, then moves the
 * cursors. Rows are always written before the cursor that covers them, so a run that stops at
 * any point leaves a cursor the reader can trust; the next run reads the rest again (writes are
 * upserts, so nothing is stored twice).
 *
 * Games whose cursors stand at the same block share one `eth_getLogs` request (the filter takes
 * a list of addresses). A game that lags behind catches up alone until it reaches the others.
 */

export interface IndexedGameConfig {
  readonly season: string;
  readonly chainId: number;
  /** Lowercase `0x` address. */
  readonly game: string;
  readonly deployBlock: number;
}

export interface IndexerRun {
  readonly games: readonly IndexedGameConfig[];
  readonly chain: ChainSource;
  readonly store: IndexStore;
  readonly governor: SpanGovernor;
  /** Wall clock time the run may take, in milliseconds. */
  readonly budgetMs: number;
  /** Blocks below the head that are left for the next run, as a guard against reorgs. */
  readonly confirmations: bigint;
  /** Buffered rows that make the run write them at once. */
  readonly flushRows?: number;
  /** Milliseconds between writes while the run reads. */
  readonly flushIntervalMs?: number;
  readonly retry?: PageRetry;
  readonly now?: () => number;
  readonly sleep?: (ms: number) => Promise<void>;
}

export interface GameProgress {
  readonly season: string;
  readonly game: string;
  /** The newest block fully indexed after the run. */
  readonly lastBlock: string;
  /** Rows written by the run. */
  readonly events: number;
}

export interface IndexerResult {
  readonly head: string;
  /** The newest block the run would index (the head minus the confirmations). */
  readonly target: string;
  /** True when every game reached the target. */
  readonly caughtUp: boolean;
  readonly pages: number;
  /** Logs of the game addresses that are not events of the game ABI. */
  readonly skippedLogs: number;
  readonly games: readonly GameProgress[];
}

const DEFAULT_FLUSH_ROWS = 500;
const DEFAULT_FLUSH_INTERVAL_MS = 2_000;

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

interface GameState {
  readonly config: IndexedGameConfig;
  /** The next block to read. */
  next: bigint;
  /** The newest block written to the store's cursor. */
  stored: bigint;
  events: number;
}

export async function runIndexer(run: IndexerRun): Promise<IndexerResult> {
  const now = run.now ?? Date.now;
  const sleep = run.sleep ?? wait;
  const retry = run.retry ?? DEFAULT_PAGE_RETRY;
  const flushRows = run.flushRows ?? DEFAULT_FLUSH_ROWS;
  const flushIntervalMs = run.flushIntervalMs ?? DEFAULT_FLUSH_INTERVAL_MS;
  const deadline = now() + run.budgetMs;

  const chainIds = new Set(run.games.map((game) => game.chainId));
  if (chainIds.size > 1) throw new Error('One run indexes the games of one chain.');
  const chainId = run.games[0]?.chainId;

  const head = await run.chain.head();
  const target = head - run.confirmations;
  if (chainId === undefined) {
    return {
      head: head.toString(10),
      target: target.toString(10),
      caughtUp: true,
      pages: 0,
      skippedLogs: 0,
      games: [],
    };
  }

  const addresses = run.games.map((game) => game.game);
  const cursors = await run.store.readCursors(chainId, addresses);
  const missing = run.games.filter((game) => !cursors.has(game.game));
  await run.store.createCursors(
    chainId,
    missing.map((game) => ({ game: game.game, fromBlock: BigInt(game.deployBlock) })),
  );

  const states: GameState[] = run.games.map((config) => {
    const cursor = cursors.get(config.game);
    const lastBlock = cursor?.lastBlock ?? BigInt(config.deployBlock) - 1n;
    return { config, next: lastBlock + 1n, stored: lastBlock, events: 0 };
  });

  let buffer: GameEventRow[] = [];
  let lastFlush = now();
  const blockTimes = new Map<bigint, bigint>();
  let pages = 0;
  let skippedLogs = 0;

  const flush = async (): Promise<void> => {
    if (buffer.length > 0) {
      await run.store.writeEvents(buffer);
      buffer = [];
    }
    // Games that read to the same block move with one request.
    const byBlock = new Map<bigint, string[]>();
    for (const state of states) {
      const read = state.next - 1n;
      if (read <= state.stored) continue;
      byBlock.set(read, [...(byBlock.get(read) ?? []), state.config.game]);
    }
    for (const [lastBlock, games] of byBlock) {
      await run.store.advanceCursors(chainId, games, lastBlock);
      for (const state of states) if (games.includes(state.config.game)) state.stored = lastBlock;
    }
    lastFlush = now();
  };

  const timeOf = async (log: RawLog): Promise<bigint> => {
    if (log.blockTimestamp !== undefined) return log.blockTimestamp;
    const known = blockTimes.get(log.blockNumber);
    if (known !== undefined) return known;
    const time = await run.chain.blockTime(log.blockNumber);
    blockTimes.set(log.blockNumber, time);
    return time;
  };

  let failures = 0;
  try {
    while (now() < deadline) {
      const pending = states.filter((state) => state.next <= target);
      if (pending.length === 0) break;
      const start = pending.reduce((low, state) => (state.next < low ? state.next : low), target);
      const group = pending.filter((state) => state.next === start);
      // Stop the page before the next lagging cursor, so the games meet and share reads.
      const limit = pending
        .filter((state) => state.next > start)
        .reduce((low, state) => (state.next - 1n < low ? state.next - 1n : low), target);
      const span = run.governor.next(limit - start + 1n);
      const toBlock = start + span - 1n;

      let logs: RawLog[];
      try {
        logs = await run.chain.logs(
          group.map((state) => state.config.game),
          start,
          toBlock,
        );
      } catch (error) {
        if (isRangeLimitError(error)) {
          // Nothing smaller than one block can be asked for.
          if (span <= 1n) throw error;
          run.governor.refused(span, suggestedSpan(error));
          continue;
        }
        failures += 1;
        if (failures >= retry.attempts) throw error;
        const delay = retryDelay(failures, retry);
        if (now() + delay >= deadline) break;
        await sleep(delay);
        continue;
      }
      run.governor.accepted(span);
      failures = 0;
      pages += 1;

      for (const log of logs) {
        const state = group.find(
          (candidate) => candidate.config.game === log.address.toLowerCase(),
        );
        if (state === undefined) {
          skippedLogs += 1;
          continue;
        }
        const event = decodeGameLog(log);
        if (event === undefined) {
          skippedLogs += 1;
          continue;
        }
        buffer.push(eventRow(chainId, log, event, await timeOf(log)));
        state.events += 1;
      }
      for (const state of group) state.next = toBlock + 1n;

      if (buffer.length >= flushRows || now() - lastFlush >= flushIntervalMs) await flush();
    }
  } finally {
    // What was read before a failure is still written, rows first.
    await flush();
  }

  return {
    head: head.toString(10),
    target: target.toString(10),
    caughtUp: states.every((state) => state.next > target),
    pages,
    skippedLogs,
    games: states.map((state) => ({
      season: state.config.season,
      game: state.config.game,
      lastBlock: state.stored.toString(10),
      events: state.events,
    })),
  };
}
