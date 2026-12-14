import { logKey, mergeLogs, type LogPosition } from './indexed-events.ts';
import { readLogPages, type BlockRange, type PageRetry, type SpanGovernor } from './log-pager.ts';

/**
 * Every log of one contract since its deployment, read once per visit and kept in memory. All
 * event lists of the client filter this one scan, so a new block costs one log query for every
 * list together, and a visit reads each old block once. Logs are public: nothing confidential
 * is kept here.
 *
 * Logs of the newest `settleBlocks` blocks are read again on every sync, so a block that a
 * reorganization replaced leaves no stale log behind.
 *
 * A `seed` (the Supabase index, `indexed-events.ts`) may serve settled blocks before the chain
 * is asked: the scan takes the blocks the seed covers and reads only the rest from the chain.
 * A seed that fails or covers nothing leaves the scan exactly as it was.
 */

/** Settled logs a seed served, complete for every block up to `toBlock`. */
export interface SeededLogs<T> {
  readonly logs: readonly T[];
  /** The last block whose logs are all in `logs`. */
  readonly toBlock: bigint;
}

export interface LogScannerOptions<T> {
  /** The first block to read: the deployment block of the contract. */
  readonly fromBlock: bigint;
  /** The newest block of the endpoint. */
  readonly latest: () => Promise<bigint>;
  /** Reads the logs of one page, oldest first. */
  readonly read: (page: BlockRange) => Promise<readonly T[]>;
  readonly governor: SpanGovernor;
  /** Blocks at the head that are read again on every sync. */
  readonly settleBlocks: bigint;
  readonly retry?: PageRetry;
  readonly sleep?: (ms: number) => Promise<void>;
  /**
   * Serves settled logs of a range from somewhere faster than the chain, or undefined when it
   * cannot. Asked only when at least `seedMinBlocks` settled blocks are unread.
   */
  readonly seed?: (range: BlockRange) => Promise<SeededLogs<T> | undefined>;
  /** Unread settled blocks that make a sync ask the seed first. Default: 1. */
  readonly seedMinBlocks?: bigint;
}

export interface LogScanner<T> {
  /**
   * Reads the blocks added since the last sync and resolves to every log, oldest first. Calls
   * while a sync runs share one more sync after it, so nobody gets logs older than the call and
   * the endpoint gets at most one extra pass.
   */
  readonly sync: () => Promise<readonly T[]>;
}

export function createLogScanner<T extends LogPosition>(
  options: LogScannerOptions<T>,
): LogScanner<T> {
  const committed: T[] = [];
  /** The positions of the logs in `committed`: a log is never kept twice. */
  const committedKeys = new Set<string>();
  /** The last block whose logs are all in `committed`. */
  let committedTo = options.fromBlock - 1n;
  /** The logs of the unsettled head the last sync read. */
  let head: readonly T[] = [];
  let running: Promise<readonly T[]> | undefined;
  let queued: Promise<readonly T[]> | undefined;

  const commit = (log: T): void => {
    const key = logKey(log);
    if (committedKeys.has(key)) return;
    committedKeys.add(key);
    committed.push(log);
  };

  /** Everything the scan holds, oldest first, each log once. */
  const all = (): readonly T[] => [
    ...committed,
    ...mergeLogs(head).filter((log) => !committedKeys.has(logKey(log))),
  ];

  /** Takes the settled blocks the seed serves, up to `settled`. A failing seed takes nothing. */
  const seedUpTo = async (settled: bigint): Promise<void> => {
    const { seed } = options;
    if (seed === undefined || settled - committedTo < (options.seedMinBlocks ?? 1n)) return;
    const range = { fromBlock: committedTo + 1n, toBlock: settled };
    const seeded = await seed(range).catch(() => undefined);
    if (seeded === undefined || seeded.toBlock < range.fromBlock) return;
    const to = seeded.toBlock < settled ? seeded.toBlock : settled;
    for (const log of mergeLogs(seeded.logs)) {
      const block = log.blockNumber;
      if (block !== null && block >= range.fromBlock && block <= to) commit(log);
    }
    committedTo = to;
  };

  const run = async (): Promise<readonly T[]> => {
    const latest = await options.latest();
    // An endpoint behind the last sync (a node of a load balancer) adds nothing.
    if (latest < options.fromBlock || latest <= committedTo) return all();
    const settled = latest - options.settleBlocks;
    await seedUpTo(settled);
    const recent: T[] = [];
    await readLogPages({
      range: { fromBlock: committedTo + 1n, toBlock: latest },
      governor: options.governor,
      read: options.read,
      ...(options.retry === undefined ? {} : { retry: options.retry }),
      ...(options.sleep === undefined ? {} : { sleep: options.sleep }),
      // Each page is kept as soon as it is read: a failure later on keeps the progress.
      onPage: (page, logs) => {
        for (const log of logs) {
          const block = log.blockNumber ?? latest;
          if (block <= settled) commit(log);
          else recent.push(log);
        }
        const settledTo = page.toBlock < settled ? page.toBlock : settled;
        if (settledTo > committedTo) committedTo = settledTo;
      },
    });
    head = recent;
    return all();
  };

  const start = (): Promise<readonly T[]> => {
    const current = run().finally(() => {
      running = undefined;
    });
    running = current;
    return current;
  };

  return {
    sync() {
      if (running === undefined) return start();
      queued ??= running
        .catch(() => undefined)
        .then(() => {
          queued = undefined;
          return start();
        });
      return queued;
    },
  };
}
