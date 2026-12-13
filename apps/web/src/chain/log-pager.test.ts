import { describe, expect, it, vi } from 'vitest';

import {
  DEFAULT_PAGE_RETRY,
  SpanGovernor,
  isRangeLimitError,
  readLogPages,
  retryDelay,
  suggestedSpan,
  type BlockRange,
} from './log-pager.ts';

/** The JSON-RPC error Alchemy's free tier returns, as viem wraps an HTTP 400 answer. */
function alchemyRefusal(from: string, to: string) {
  const details = JSON.stringify({
    code: -32600,
    message: `Under the Free tier plan, you can make eth_getLogs requests with up to a 10 block range. Based on your parameters, this block range should work: [${from}, ${to}]. Upgrade to PAYG for expanded block range.`,
  });
  return Object.assign(new Error('HTTP request failed.\n\nStatus: 400'), {
    name: 'HttpRequestError',
    details,
  });
}

/** Infura's refusal of a query with too many results. */
const infuraRefusal = Object.assign(new Error('RPC Request failed.'), {
  name: 'LimitExceededRpcError',
  code: -32005,
  cause: { message: 'query returned more than 10000 results', code: -32005 },
});

/** A generic range refusal without a size. */
const genericRefusal = Object.assign(new Error('block range is too wide'), { code: -32600 });

/** A provider that answers ranges up to `limit` blocks and refuses larger ones. */
function provider(limit: bigint, refusal: (range: BlockRange) => Error) {
  return vi.fn((range: BlockRange) => {
    const size = range.toBlock - range.fromBlock + 1n;
    if (size > limit) return Promise.reject(refusal(range));
    return Promise.resolve([`${range.fromBlock}-${range.toBlock}`]);
  });
}

const noWait = (): Promise<void> => Promise.resolve();

describe('isRangeLimitError', () => {
  it('knows the refusals of common providers', () => {
    expect(isRangeLimitError(alchemyRefusal('0xbc244f', '0xbc2458'))).toBe(true);
    expect(isRangeLimitError(infuraRefusal)).toBe(true);
    expect(isRangeLimitError(genericRefusal)).toBe(true);
    expect(isRangeLimitError({ message: 'Log response size exceeded.' })).toBe(true);
    expect(isRangeLimitError({ message: 'eth_getLogs is limited to a 1000 blocks range' })).toBe(
      true,
    );
  });

  it('does not take a rate limit or an outage for a range refusal', () => {
    expect(isRangeLimitError({ code: 429, message: 'Too Many Requests' })).toBe(false);
    expect(isRangeLimitError({ code: -32005, message: 'daily request count exceeded' })).toBe(
      false,
    );
    expect(isRangeLimitError(new Error('fetch failed'))).toBe(false);
    expect(isRangeLimitError(undefined)).toBe(false);
  });
});

describe('suggestedSpan', () => {
  it('reads the range Alchemy suggests and the limit it states', () => {
    expect(suggestedSpan(alchemyRefusal('0xbc244f', '0xbc2458'))).toBe(10n);
  });

  it('names no size when the refusal names none', () => {
    expect(suggestedSpan(infuraRefusal)).toBeUndefined();
    expect(suggestedSpan(genericRefusal)).toBeUndefined();
  });
});

describe('SpanGovernor', () => {
  it('starts small and doubles after every answered page, up to the maximum', () => {
    const governor = new SpanGovernor({ initial: 10n, max: 50n });
    expect(governor.next(1_000n)).toBe(10n);
    governor.accepted(10n);
    expect(governor.next(1_000n)).toBe(20n);
    governor.accepted(20n);
    governor.accepted(40n);
    expect(governor.next(1_000n)).toBe(50n);
    governor.accepted(50n);
    expect(governor.next(1_000n)).toBe(50n);
  });

  it('never asks for more than the rest of the range', () => {
    const governor = new SpanGovernor({ initial: 10n, max: 10_000n });
    expect(governor.next(4n)).toBe(4n);
  });

  it('shrinks to the size the endpoint names and stays there', () => {
    const governor = new SpanGovernor({ initial: 10n, max: 10_000n });
    governor.accepted(10n);
    governor.refused(20n, 10n);
    expect(governor.next(1_000n)).toBe(10n);
    governor.accepted(10n);
    expect(governor.next(1_000n)).toBe(10n);
    expect(governor.cap).toBe(10n);
  });

  it('halves a refused page that names no size', () => {
    const governor = new SpanGovernor({ initial: 800n, max: 10_000n });
    governor.refused(800n, undefined);
    expect(governor.next(10_000n)).toBe(400n);
    governor.refused(400n, undefined);
    expect(governor.next(10_000n)).toBe(200n);
  });

  it('reads the whole range at once on an endpoint without a limit', () => {
    const governor = new SpanGovernor({ initial: undefined, max: undefined });
    expect(governor.next(123_456n)).toBe(123_456n);
    governor.refused(123_456n, undefined);
    expect(governor.next(123_456n)).toBe(61_728n);
  });
});

describe('readLogPages', () => {
  it('learns a 10 block limit from one refusal and reads the range in 10 block pages', async () => {
    const read = provider(10n, (range) =>
      alchemyRefusal(
        `0x${range.fromBlock.toString(16)}`,
        `0x${(range.fromBlock + 9n).toString(16)}`,
      ),
    );
    const governor = new SpanGovernor({ initial: 10n, max: 10_000n });
    const logs = await readLogPages({
      range: { fromBlock: 100n, toBlock: 159n },
      governor,
      read,
      sleep: noWait,
    });
    expect(logs).toEqual(['100-109', '110-119', '120-129', '130-139', '140-149', '150-159']);
    // One refused page of 20 blocks, then the limit holds.
    expect(
      read.mock.calls.filter(([range]) => range.toBlock - range.fromBlock + 1n > 10n),
    ).toHaveLength(1);
    expect(governor.cap).toBe(10n);
  });

  it('grows the page on an endpoint that takes large ranges', async () => {
    const read = provider(10_000n, () => genericRefusal);
    const governor = new SpanGovernor({ initial: 10n, max: 10_000n });
    await readLogPages({
      range: { fromBlock: 0n, toBlock: 99_999n },
      governor,
      read,
      sleep: noWait,
    });
    // 10, 20, 40, ... 5,120 blocks, then pages of 10,000: far fewer than 10,000 queries.
    expect(read.mock.calls.length).toBeLessThan(25);
    expect(read).not.toHaveBeenCalledWith(
      expect.objectContaining({ fromBlock: 0n, toBlock: 99_999n }),
    );
  });

  it('halves a page that returned too many results until the endpoint answers', async () => {
    const read = provider(300n, () => infuraRefusal);
    const governor = new SpanGovernor({ initial: 1_000n, max: 10_000n });
    const logs = await readLogPages({
      range: { fromBlock: 0n, toBlock: 499n },
      governor,
      read,
      sleep: noWait,
    });
    expect(logs[0]).toBe('0-249');
    expect(logs.at(-1)).toBe('250-499');
    expect(governor.cap).toBe(250n);
  });

  it('fails when even one block is refused, without looping', async () => {
    const read = vi.fn(() => Promise.reject(genericRefusal));
    const governor = new SpanGovernor({ initial: 10n, max: 10_000n });
    await expect(
      readLogPages({ range: { fromBlock: 0n, toBlock: 99n }, governor, read, sleep: noWait }),
    ).rejects.toBe(genericRefusal);
    // 10, 5, 2, 1: four tries at most.
    expect(read).toHaveBeenCalledTimes(4);
  });

  it('retries other errors a bounded number of times with growing pauses', async () => {
    const outage = new Error('fetch failed');
    const read = vi.fn(() => Promise.reject(outage));
    const sleep = vi.fn<(ms: number) => Promise<void>>(noWait);
    const governor = new SpanGovernor({ initial: 10n, max: 10_000n });
    await expect(
      readLogPages({ range: { fromBlock: 0n, toBlock: 9n }, governor, read, sleep }),
    ).rejects.toBe(outage);
    expect(read).toHaveBeenCalledTimes(DEFAULT_PAGE_RETRY.attempts);
    expect(sleep.mock.calls.map(([ms]) => ms)).toEqual([1_000, 2_000, 4_000]);
    // The page size is not touched by an outage.
    expect(governor.next(100n)).toBe(10n);
  });

  it('recovers after a passing outage and hands each page over as it is read', async () => {
    let calls = 0;
    const read = vi.fn((range: BlockRange) => {
      calls += 1;
      return calls === 2 ? Promise.reject(new Error('502')) : Promise.resolve([range.fromBlock]);
    });
    const pages: bigint[] = [];
    const logs = await readLogPages({
      range: { fromBlock: 0n, toBlock: 29n },
      governor: new SpanGovernor({ initial: 10n, max: 10n }),
      read,
      sleep: noWait,
      onPage: (page) => pages.push(page.fromBlock),
    });
    expect(logs).toEqual([0n, 10n, 20n]);
    expect(pages).toEqual([0n, 10n, 20n]);
  });
});

describe('retryDelay', () => {
  it('doubles from the base and stops at the cap', () => {
    const retry = { attempts: 10, baseDelayMs: 1_000, maxDelayMs: 8_000 };
    expect([1, 2, 3, 4, 5, 6].map((failures) => retryDelay(failures, retry))).toEqual([
      1_000, 2_000, 4_000, 8_000, 8_000, 8_000,
    ]);
  });
});
