import { describe, expect, it, vi } from 'vitest';

import { SpanGovernor, type BlockRange } from './log-pager.ts';
import { createLogScanner } from './log-scanner.ts';

interface Log {
  readonly blockNumber: bigint;
  readonly id: string;
}

/** A chain with one log in every block, read through a 10 block limit. */
function chain(head: { latest: bigint }) {
  const read = vi.fn((range: BlockRange) => {
    const logs: Log[] = [];
    for (let block = range.fromBlock; block <= range.toBlock; block += 1n) {
      logs.push({ blockNumber: block, id: `log-${block}` });
    }
    return Promise.resolve(logs);
  });
  const scanner = createLogScanner<Log>({
    fromBlock: 100n,
    latest: () => Promise.resolve(head.latest),
    read,
    governor: new SpanGovernor({ initial: 10n, max: 10n }),
    settleBlocks: 3n,
    sleep: () => Promise.resolve(),
  });
  return { scanner, read };
}

describe('createLogScanner', () => {
  it('reads every block once and then only the new head', async () => {
    const head = { latest: 129n };
    const { scanner, read } = chain(head);
    expect(await scanner.sync()).toHaveLength(30);
    expect(read).toHaveBeenCalledTimes(3);

    head.latest = 134n;
    const logs = await scanner.sync();
    expect(logs.map((log) => log.blockNumber)).toEqual(
      Array.from({ length: 35 }, (_, index) => 100n + BigInt(index)),
    );
    // Only the unsettled head (127 to 129) and the new blocks were read again.
    expect(read.mock.calls.at(-1)?.[0]).toEqual({ fromBlock: 127n, toBlock: 134n });
  });

  it('shares one sync between callers, and one more sync for callers who came during it', async () => {
    const head = { latest: 109n };
    const { scanner, read } = chain(head);
    const first = scanner.sync();
    const second = scanner.sync();
    const third = scanner.sync();
    expect(second).toBe(third);
    await Promise.all([first, second, third]);
    // The first sync, then one shared follow-up that reads only the unsettled head.
    expect(read).toHaveBeenCalledTimes(2);
  });

  it('keeps the pages read before a failure, and resumes after them', async () => {
    const head = { latest: 139n };
    let fail = true;
    const read = vi.fn((range: BlockRange) => {
      if (fail && range.fromBlock === 120n) return Promise.reject(new Error('fetch failed'));
      return Promise.resolve([{ blockNumber: range.fromBlock, id: `page-${range.fromBlock}` }]);
    });
    const scanner = createLogScanner<Log>({
      fromBlock: 100n,
      latest: () => Promise.resolve(head.latest),
      read,
      governor: new SpanGovernor({ initial: 10n, max: 10n }),
      settleBlocks: 3n,
      retry: { attempts: 2, baseDelayMs: 1, maxDelayMs: 1 },
      sleep: () => Promise.resolve(),
    });
    await expect(scanner.sync()).rejects.toThrow('fetch failed');
    fail = false;
    const logs = await scanner.sync();
    expect(logs.map((log) => log.id)).toEqual(['page-100', 'page-110', 'page-120', 'page-130']);
    expect(read.mock.calls.filter(([range]) => range.fromBlock === 100n)).toHaveLength(1);
  });

  it('keeps what it has when the endpoint answers from behind the last sync', async () => {
    const head = { latest: 120n };
    const { scanner, read } = chain(head);
    const before = await scanner.sync();
    head.latest = 110n;
    const calls = read.mock.calls.length;
    expect(await scanner.sync()).toEqual(before);
    expect(read).toHaveBeenCalledTimes(calls);
  });
});

interface PositionedLog {
  readonly blockNumber: bigint;
  readonly logIndex: number;
  readonly source: string;
}

/** Two logs in every block, from `source`. */
function twoPerBlock(range: BlockRange, source: string): PositionedLog[] {
  const logs: PositionedLog[] = [];
  for (let block = range.fromBlock; block <= range.toBlock; block += 1n) {
    logs.push(
      { blockNumber: block, logIndex: 0, source },
      { blockNumber: block, logIndex: 1, source },
    );
  }
  return logs;
}

/** A chain with two logs per block and a seed that covers blocks up to `indexedTo`. */
function seededChain(head: { latest: bigint }, seed: { indexedTo: bigint; fail?: boolean }) {
  const read = vi.fn((range: BlockRange) => Promise.resolve(twoPerBlock(range, 'chain')));
  const seedFn = vi.fn((range: BlockRange) => {
    if (seed.fail === true) return Promise.reject(new Error('index down'));
    if (seed.indexedTo < range.fromBlock) return Promise.resolve(undefined);
    const toBlock = seed.indexedTo < range.toBlock ? seed.indexedTo : range.toBlock;
    return Promise.resolve({
      logs: twoPerBlock({ fromBlock: range.fromBlock, toBlock }, 'index'),
      toBlock,
    });
  });
  const scanner = createLogScanner<PositionedLog>({
    fromBlock: 100n,
    latest: () => Promise.resolve(head.latest),
    read,
    governor: new SpanGovernor({ initial: 10n, max: 10n }),
    settleBlocks: 3n,
    sleep: () => Promise.resolve(),
    seed: seedFn,
    seedMinBlocks: 20n,
  });
  return { scanner, read, seed: seedFn };
}

/** Every position from block `from` to block `to`, two per block. */
function positions(from: bigint, to: bigint): string[] {
  const keys: string[] = [];
  for (let block = from; block <= to; block += 1n) keys.push(`${block}:0`, `${block}:1`);
  return keys;
}

const keyOf = (log: PositionedLog) => `${log.blockNumber}:${log.logIndex}`;

describe('createLogScanner with a seed', () => {
  it('takes the indexed blocks from the seed and reads only newer blocks from the chain', async () => {
    const head = { latest: 199n };
    const { scanner, read, seed } = seededChain(head, { indexedTo: 180n });
    const logs = await scanner.sync();
    expect(seed).toHaveBeenCalledWith({ fromBlock: 100n, toBlock: 196n });
    expect(read.mock.calls.map(([range]) => range)).toEqual([
      { fromBlock: 181n, toBlock: 190n },
      { fromBlock: 191n, toBlock: 199n },
    ]);
    // No gap and no position twice.
    expect(logs.map(keyOf)).toEqual(positions(100n, 199n));
    expect(logs.filter((log) => log.source === 'index')).toHaveLength(2 * 81);
  });

  it('never takes more than the settled blocks from the seed', async () => {
    const head = { latest: 199n };
    const { scanner, read } = seededChain(head, { indexedTo: 250n });
    const logs = await scanner.sync();
    // The index is ahead of this endpoint: the unsettled head still comes from the chain.
    expect(read.mock.calls.map(([range]) => range)).toEqual([{ fromBlock: 197n, toBlock: 199n }]);
    expect(logs.map(keyOf)).toEqual(positions(100n, 199n));
    expect(
      logs.filter((log) => log.blockNumber > 196n).every((log) => log.source === 'chain'),
    ).toBe(true);
  });

  it('reads everything from the chain when the seed fails', async () => {
    const head = { latest: 129n };
    const { scanner, read } = seededChain(head, { indexedTo: 120n, fail: true });
    const logs = await scanner.sync();
    expect(read).toHaveBeenCalledTimes(3);
    expect(logs.map(keyOf)).toEqual(positions(100n, 129n));
    expect(logs.every((log) => log.source === 'chain')).toBe(true);
  });

  it('reads everything from the chain when the seed covers nothing', async () => {
    const head = { latest: 129n };
    const { scanner } = seededChain(head, { indexedTo: 50n });
    const logs = await scanner.sync();
    expect(logs.map(keyOf)).toEqual(positions(100n, 129n));
    expect(logs.every((log) => log.source === 'chain')).toBe(true);
  });

  it('asks the seed only when enough settled blocks are unread', async () => {
    const head = { latest: 199n };
    const state = { indexedTo: 180n };
    const { scanner, seed } = seededChain(head, state);
    await scanner.sync();
    head.latest = 210n;
    state.indexedTo = 205n;
    const logs = await scanner.sync();
    // 14 settled blocks behind: below the threshold of 20, so only the chain was read.
    expect(seed).toHaveBeenCalledTimes(1);
    expect(logs.map(keyOf)).toEqual(positions(100n, 210n));

    head.latest = 240n;
    state.indexedTo = 230n;
    const later = await scanner.sync();
    expect(seed).toHaveBeenCalledTimes(2);
    expect(seed).toHaveBeenLastCalledWith({ fromBlock: 208n, toBlock: 237n });
    expect(later.map(keyOf)).toEqual(positions(100n, 240n));
  });

  it('ignores seeded logs outside the range it asked for', async () => {
    const head = { latest: 199n };
    const read = vi.fn((range: BlockRange) => Promise.resolve(twoPerBlock(range, 'chain')));
    const scanner = createLogScanner<PositionedLog>({
      fromBlock: 100n,
      latest: () => Promise.resolve(head.latest),
      read,
      governor: new SpanGovernor({ initial: 100n, max: 100n }),
      settleBlocks: 3n,
      seed: () =>
        Promise.resolve({
          logs: [
            { blockNumber: 50n, logIndex: 0, source: 'index' },
            ...twoPerBlock({ fromBlock: 100n, toBlock: 150n }, 'index'),
            { blockNumber: 150n, logIndex: 1, source: 'index' },
            { blockNumber: 151n, logIndex: 0, source: 'index' },
          ],
          toBlock: 150n,
        }),
    });
    const logs = await scanner.sync();
    expect(logs.map(keyOf)).toEqual(positions(100n, 199n));
    expect(logs.find((log) => log.blockNumber === 151n)?.source).toBe('chain');
  });
});
