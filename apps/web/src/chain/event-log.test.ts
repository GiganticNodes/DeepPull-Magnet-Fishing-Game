import { describe, expect, it } from 'vitest';

import { blockChunks } from './event-log.ts';

describe('blockChunks', () => {
  it('reads the whole range at once without a chunk size', () => {
    expect(blockChunks(12n, 900_000n, undefined)).toEqual([{ fromBlock: 12n, toBlock: 900_000n }]);
  });

  it('cuts a range into chunks of equal size and a shorter last one', () => {
    expect(blockChunks(0n, 25_000n, 10_000n)).toEqual([
      { fromBlock: 0n, toBlock: 9_999n },
      { fromBlock: 10_000n, toBlock: 19_999n },
      { fromBlock: 20_000n, toBlock: 25_000n },
    ]);
  });

  it('keeps the chunk borders when the range grows, so finished chunks are read once', () => {
    const before = blockChunks(100n, 20_150n, 10_000n);
    const after = blockChunks(100n, 30_400n, 10_000n);
    expect(after.slice(0, 2)).toEqual(before.slice(0, 2));
    expect(before[1]).toEqual({ fromBlock: 10_100n, toBlock: 20_099n });
  });

  it('covers a season of 216,000 blocks within the limits of a public endpoint', () => {
    const chunks = blockChunks(5_000_000n, 5_216_000n, 10_000n);
    expect(chunks).toHaveLength(22);
    expect(chunks.every((range) => range.toBlock - range.fromBlock < 10_000n)).toBe(true);
    expect(chunks.at(-1)?.toBlock).toBe(5_216_000n);
  });

  it('gives nothing for an empty range and refuses an empty chunk', () => {
    expect(blockChunks(10n, 9n, 100n)).toEqual([]);
    expect(blockChunks(10n, 10n, 100n)).toEqual([{ fromBlock: 10n, toBlock: 10n }]);
    expect(() => blockChunks(0n, 10n, 0n)).toThrow(RangeError);
  });
});
