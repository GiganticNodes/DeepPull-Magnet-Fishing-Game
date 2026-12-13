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
