import type { SupabaseClient } from '@supabase/supabase-js';
import { getAddress } from 'viem';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  createEventIndex,
  IndexRowError,
  IndexTimeoutError,
  logKey,
  mergeLogs,
  readStitched,
  retainLiveEvents,
  rowToLog,
  watchIndexedEvents,
  type IndexScope,
} from './indexed-events.ts';
import type { BlockRange } from './log-pager.ts';

const GAME = '0x3bC724eFab80C13BeFDF5A425cA20c4d54B42350';
const GAME_LOWER = GAME.toLowerCase();
const OTHER_GAME = '0x88c6ce93d70f00babbd23374e3572567cf7bb3b6';
const ME = '0x00000000000000000000000000000000000000aa';
const YOU = '0x00000000000000000000000000000000000000bb';
const SCOPE: IndexScope = { chainId: 11155111, game: GAME, deployBlock: 1_000n };

type Row = Record<string, unknown>;

function hash(n: number): string {
  return `0x${n.toString(16).padStart(64, '0')}`;
}

/** A `game_events` row as the indexer writes it. */
function castRow(block: number, logIndex: number, player = ME, overrides: Row = {}): Row {
  return {
    chain_id: SCOPE.chainId,
    game: GAME_LOWER,
    block_number: block,
    log_index: logIndex,
    tx_hash: hash(block * 100 + logIndex),
    block_time: new Date((1_800_000_000 + block * 12) * 1_000).toISOString(),
    event_name: 'Cast',
    player,
    args: {
      player,
      lakeId: 2,
      cellIndex: 41,
      toolClass: 1,
      recordId: String(block * 10 + logIndex),
    },
    ...overrides,
  };
}

interface Behavior {
  /** Errors the next requests answer with, one per request. */
  errors: unknown[];
  /** True to never answer. */
  hang: boolean;
  /** Rows per answer at most, as a project's `max-rows` would. */
  maxRows: number | undefined;
}

/** A query of the fake project: applies the filters supabase-js would send to PostgREST. */
class FakeQuery implements PromiseLike<{ data: unknown; error: unknown }> {
  readonly #filters: ((row: Row) => boolean)[] = [];
  #limit = Infinity;
  #single = false;
  signal: AbortSignal | undefined;
  readonly table: string;
  readonly rows: readonly Row[];
  readonly behavior: Behavior;

  constructor(table: string, rows: readonly Row[], behavior: Behavior, log: FakeQuery[]) {
    this.table = table;
    this.rows = rows;
    this.behavior = behavior;
    log.push(this);
  }

  select(): this {
    return this;
  }

  eq(column: string, value: unknown): this {
    this.#filters.push((row) => row[column] === value);
    return this;
  }

  gte(column: string, value: string): this {
    this.#filters.push((row) => BigInt(String(row[column])) >= BigInt(value));
    return this;
  }

  lte(column: string, value: string): this {
    this.#filters.push((row) => BigInt(String(row[column])) <= BigInt(value));
    return this;
  }

  in(column: string, values: readonly unknown[]): this {
    this.#filters.push((row) => values.includes(row[column]));
    return this;
  }

  or(expression: string): this {
    const match =
      /^block_number\.gt\.(\d+),and\(block_number\.eq\.(\d+),log_index\.gt\.(\d+)\)$/.exec(
        expression,
      );
    if (match === null) throw new Error(`Unexpected filter ${expression}`);
    const [, after, same, index] = match.map(Number);
    this.#filters.push((row) => {
      const block = Number(row.block_number);
      return block > Number(after) || (block === same && Number(row.log_index) > Number(index));
    });
    return this;
  }

  order(): this {
    return this;
  }

  limit(rows: number): this {
    this.#limit = rows;
    return this;
  }

  abortSignal(signal: AbortSignal): this {
    this.signal = signal;
    return this;
  }

  maybeSingle(): this {
    this.#single = true;
    return this;
  }

  then<A = { data: unknown; error: unknown }, B = never>(
    onFulfilled?: ((value: { data: unknown; error: unknown }) => A | PromiseLike<A>) | null,
    onRejected?: ((reason: unknown) => B | PromiseLike<B>) | null,
  ): PromiseLike<A | B> {
    const answer = new Promise<{ data: unknown; error: unknown }>((resolve) => {
      if (this.behavior.hang) return;
      const error = this.behavior.errors.shift();
      if (error !== undefined) {
        resolve({ data: null, error });
        return;
      }
      const matching = this.rows
        .filter((row) => this.#filters.every((filter) => filter(row)))
        .sort(
          (a, b) =>
            Number(a.block_number) - Number(b.block_number) ||
            Number(a.log_index) - Number(b.log_index),
        );
      if (this.#single) {
        resolve({ data: matching[0] ?? null, error: null });
        return;
      }
      const cap = Math.min(this.#limit, this.behavior.maxRows ?? Infinity);
      resolve({ data: matching.slice(0, cap), error: null });
    });
    return answer.then(onFulfilled, onRejected);
  }
}

interface FakeChannel {
  readonly name: string;
  readonly on: ReturnType<typeof vi.fn>;
  readonly subscribe: ReturnType<typeof vi.fn>;
  readonly handlers: ((payload: { new: unknown }) => void)[];
  readonly filters: unknown[];
}

/** A fake Supabase project with `index_cursor`, `game_events`, and realtime channels. */
function project(tables: { cursor?: Row[]; events?: Row[] } = {}) {
  const behavior: Behavior = { errors: [], hang: false, maxRows: undefined };
  const queries: FakeQuery[] = [];
  const channels: FakeChannel[] = [];
  const removeChannel = vi.fn(() => Promise.resolve('ok'));
  const client = {
    from: (table: string) =>
      new FakeQuery(
        table,
        table === 'index_cursor' ? (tables.cursor ?? []) : (tables.events ?? []),
        behavior,
        queries,
      ),
    channel: vi.fn((name: string) => {
      const channel: FakeChannel = {
        name,
        handlers: [],
        filters: [],
        on: vi.fn(
          (_type: string, filter: unknown, handler: (payload: { new: unknown }) => void) => {
            channel.filters.push(filter);
            channel.handlers.push(handler);
            return channel;
          },
        ),
        subscribe: vi.fn(() => channel),
      };
      channels.push(channel);
      return channel;
    }),
    removeChannel,
  };
  return {
    client: client as unknown as SupabaseClient,
    behavior,
    queries,
    channels,
    removeChannel,
  };
}

function cursor(fromBlock: number, lastBlock: number): Row {
  return {
    chain_id: SCOPE.chainId,
    game: GAME_LOWER,
    from_block: fromBlock,
    last_block: lastBlock,
    updated_at: new Date().toISOString(),
  };
}

afterEach(() => {
  vi.useRealTimers();
});

describe('rowToLog', () => {
  it('turns a row back into the event the chain would give', () => {
    const log = rowToLog(castRow(1_234, 5), GAME_LOWER);
    expect(log).toEqual({
      address: GAME,
      blockNumber: 1_234n,
      logIndex: 5,
      transactionHash: hash(123_405),
      eventName: 'Cast',
      args: {
        player: getAddress(ME),
        lakeId: 2,
        cellIndex: 41,
        toolClass: 1,
        recordId: 12_345n,
      },
      time: 1_800_000_000 + 1_234 * 12,
    });
  });

  it('decodes wide integers, lists, and booleans as viem does', () => {
    const sold = rowToLog(
      castRow(10, 0, ME, {
        event_name: 'ItemsSold',
        block_number: '10',
        args: { player: ME, vehicleClass: '1', recordIds: ['1', '18446744073709551617'] },
      }),
      GAME_LOWER,
    );
    expect(sold.args.recordIds).toEqual([1n, 18_446_744_073_709_551_617n]);
    expect(sold.args.vehicleClass).toBe(1);

    const travel = rowToLog(
      castRow(11, 0, ME, {
        event_name: 'Traveled',
        args: { player: ME, from: 0, to: 3, vehicleClass: 1, arrivalTime: '1800000500' },
      }),
      GAME_LOWER,
    );
    expect(travel.args.arrivalTime).toBe(1_800_000_500n);
    expect(travel.args.to).toBe(3);

    const finalized = rowToLog(
      castRow(12, 0, ME, {
        event_name: 'PurchaseFinalized',
        args: { player: ME, purchaseId: '7', success: true },
      }),
      GAME_LOWER,
    );
    expect(finalized.args).toEqual({ player: getAddress(ME), purchaseId: 7n, success: true });
  });

  it('refuses rows that do not decode against the ABI', () => {
    expect(() => rowToLog(castRow(1, 0, ME, { event_name: 'Nope' }), GAME_LOWER)).toThrow(
      IndexRowError,
    );
    expect(() =>
      rowToLog(castRow(1, 0, ME, { args: { player: ME, lakeId: 2 } }), GAME_LOWER),
    ).toThrow(IndexRowError);
    expect(() =>
      rowToLog(
        castRow(1, 0, ME, {
          event_name: 'PurchaseFinalized',
          args: { player: ME, purchaseId: '7', success: 'yes' },
        }),
        GAME_LOWER,
      ),
    ).toThrow(IndexRowError);
    expect(() => rowToLog(castRow(1, 0, ME, { tx_hash: '0x12' }), GAME_LOWER)).toThrow(
      IndexRowError,
    );
    expect(() => rowToLog(castRow(1, 0, ME, { block_time: 'later' }), GAME_LOWER)).toThrow(
      IndexRowError,
    );
    expect(() => rowToLog(castRow(1.5, 0), GAME_LOWER)).toThrow(IndexRowError);
  });
});

describe('createEventIndex coverage', () => {
  it('covers the deployment block to the last indexed block', async () => {
    const { client } = project({ cursor: [cursor(900, 5_000)] });
    await expect(createEventIndex(client, SCOPE).coverage()).resolves.toEqual({
      fromBlock: 1_000n,
      toBlock: 5_000n,
    });
  });

  it('is unusable without a cursor, and asks again only after a pause', async () => {
    let now = 0;
    const { client, queries } = project();
    const index = createEventIndex(client, SCOPE, { now: () => now, retryAfterMs: 1_000 });
    await expect(index.coverage()).resolves.toBeUndefined();
    await expect(index.coverage()).resolves.toBeUndefined();
    expect(queries).toHaveLength(1);
    now = 1_000;
    await index.coverage();
    expect(queries).toHaveLength(2);
  });

  it('is unusable when the cursor starts after the deployment or ends before it', async () => {
    const late = project({ cursor: [cursor(1_001, 5_000)] });
    await expect(createEventIndex(late.client, SCOPE).coverage()).resolves.toBeUndefined();
    const stale = project({ cursor: [cursor(500, 999)] });
    await expect(createEventIndex(stale.client, SCOPE).coverage()).resolves.toBeUndefined();
  });

  it('reads the cursor of its own chain and game only', async () => {
    const { client } = project({
      cursor: [
        { ...cursor(900, 5_000), game: OTHER_GAME },
        { ...cursor(900, 7_000), chain_id: 1 },
      ],
    });
    await expect(createEventIndex(client, SCOPE).coverage()).resolves.toBeUndefined();
  });

  it('throws on an error, and rests after it', async () => {
    let now = 0;
    const { client, behavior, queries } = project({ cursor: [cursor(900, 5_000)] });
    behavior.errors.push({ message: 'permission denied' });
    const index = createEventIndex(client, SCOPE, { now: () => now, retryAfterMs: 1_000 });
    await expect(index.coverage()).rejects.toThrow('refused');
    await expect(index.coverage()).resolves.toBeUndefined();
    expect(queries).toHaveLength(1);
    now = 2_000;
    await expect(index.coverage()).resolves.toEqual({ fromBlock: 1_000n, toBlock: 5_000n });
  });

  it('times out and aborts a request that does not answer', async () => {
    vi.useFakeTimers();
    const { client, behavior, queries } = project({ cursor: [cursor(900, 5_000)] });
    behavior.hang = true;
    const result = createEventIndex(client, SCOPE, { timeoutMs: 5_000 }).coverage();
    const settled = expect(result).rejects.toBeInstanceOf(IndexTimeoutError);
    await vi.advanceTimersByTimeAsync(5_000);
    await settled;
    expect(queries[0]?.signal?.aborted).toBe(true);
  });
});

describe('createEventIndex read', () => {
  it('pages by block and log index until an empty page, oldest first', async () => {
    // Three logs in every block, so pages end in the middle of a block.
    const events = Array.from({ length: 25 }, (_, n) => castRow(1_000 + Math.floor(n / 3), n % 3));
    const { client, queries } = project({ events: [...events].reverse() });
    const logs = await createEventIndex(client, SCOPE, { pageRows: 10 }).read({
      fromBlock: 1_000n,
      toBlock: 1_100n,
    });
    expect(logs.map(logKey)).toEqual(
      events.map((row) => `${String(row.block_number)}:${String(row.log_index)}`),
    );
    // 10, 10, 5, and the empty page that ends the read.
    expect(queries).toHaveLength(4);
  });

  it('keeps paging when the project answers fewer rows than asked for', async () => {
    const events = Array.from({ length: 7 }, (_, n) => castRow(1_000 + n, 0));
    const { client, behavior } = project({ events });
    behavior.maxRows = 3;
    const logs = await createEventIndex(client, SCOPE, { pageRows: 10 }).read({
      fromBlock: 1_000n,
      toBlock: 1_100n,
    });
    expect(logs).toHaveLength(7);
  });

  it('reads the range, the events, and the player asked for', async () => {
    const events = [
      castRow(999, 0),
      castRow(1_000, 0),
      castRow(1_001, 0, YOU),
      castRow(1_002, 1, ME, {
        event_name: 'Towed',
        args: { player: ME, vehicleClass: 1 },
      }),
      castRow(1_003, 0),
      castRow(1_004, 0, ME, { game: OTHER_GAME }),
    ];
    const { client } = project({ events });
    const index = createEventIndex(client, SCOPE);
    const range = { fromBlock: 1_000n, toBlock: 1_004n };
    expect((await index.read(range)).map(logKey)).toEqual(['1000:0', '1001:0', '1002:1', '1003:0']);
    expect(
      (await index.read(range, { eventNames: ['Cast'], player: getAddress(ME) })).map(logKey),
    ).toEqual(['1000:0', '1003:0']);
    expect(await index.read(range, { eventNames: [] })).toEqual([]);
  });

  it('fails as a whole when a later page fails', async () => {
    const events = Array.from({ length: 5 }, (_, n) => castRow(1_000 + n, 0));
    const { client, behavior } = project({ events });
    behavior.errors.push(undefined, { message: 'boom' });
    await expect(
      createEventIndex(client, SCOPE, { pageRows: 2 }).read({ fromBlock: 1_000n, toBlock: 1_100n }),
    ).rejects.toThrow('refused');
  });

  it('fails on a malformed row rather than skip it', async () => {
    const { client } = project({
      events: [castRow(1_000, 0), castRow(1_001, 0, ME, { args: {} })],
    });
    await expect(
      createEventIndex(client, SCOPE).read({ fromBlock: 1_000n, toBlock: 1_100n }),
    ).rejects.toBeInstanceOf(IndexRowError);
  });
});

/** A log position with a source tag, as the stitching sees it. */
interface Tagged {
  readonly blockNumber: bigint;
  readonly logIndex: number;
  readonly source: string;
}

/** One log in each block of a range, tagged with where it was read. */
function logsIn(range: BlockRange, source: string): Tagged[] {
  const logs: Tagged[] = [];
  for (let block = range.fromBlock; block <= range.toBlock; block += 1n) {
    logs.push({ blockNumber: block, logIndex: 0, source });
  }
  return logs;
}

describe('readStitched', () => {
  it('reads the covered blocks from the index and the rest from the chain, without a gap', async () => {
    const fromIndex = vi.fn((range: BlockRange) => Promise.resolve(logsIn(range, 'index')));
    const fromChain = vi.fn((range: BlockRange) => Promise.resolve(logsIn(range, 'chain')));
    const logs = await readStitched({ fromBlock: 10n, toBlock: 20n }, 15n, fromIndex, fromChain);
    expect(fromIndex).toHaveBeenCalledWith({ fromBlock: 10n, toBlock: 15n });
    expect(fromChain).toHaveBeenCalledWith({ fromBlock: 16n, toBlock: 20n });
    expect(logs.map((log) => log.blockNumber)).toEqual(
      Array.from({ length: 11 }, (_, n) => 10n + BigInt(n)),
    );
    expect(logs.filter((log) => log.source === 'index')).toHaveLength(6);
  });

  it('reads only the index for a range it fully covers', async () => {
    const fromChain = vi.fn((range: BlockRange) => Promise.resolve(logsIn(range, 'chain')));
    const logs = await readStitched(
      { fromBlock: 10n, toBlock: 12n },
      50n,
      (range) => Promise.resolve(logsIn(range, 'index')),
      fromChain,
    );
    expect(fromChain).not.toHaveBeenCalled();
    expect(logs).toHaveLength(3);
  });

  it('reads the whole range from the chain without an index or past its coverage', async () => {
    const fromIndex = vi.fn((range: BlockRange) => Promise.resolve(logsIn(range, 'index')));
    const fromChain = vi.fn((range: BlockRange) => Promise.resolve(logsIn(range, 'chain')));
    await readStitched({ fromBlock: 10n, toBlock: 12n }, undefined, fromIndex, fromChain);
    await readStitched({ fromBlock: 10n, toBlock: 12n }, 9n, fromIndex, fromChain);
    expect(fromIndex).not.toHaveBeenCalled();
    expect(fromChain.mock.calls).toEqual([
      [{ fromBlock: 10n, toBlock: 12n }],
      [{ fromBlock: 10n, toBlock: 12n }],
    ]);
  });

  it('reads the whole range from the chain when the index fails', async () => {
    const fromChain = vi.fn((range: BlockRange) => Promise.resolve(logsIn(range, 'chain')));
    const logs = await readStitched(
      { fromBlock: 10n, toBlock: 20n },
      15n,
      () => Promise.reject(new IndexTimeoutError('slow')),
      fromChain,
    );
    expect(fromChain.mock.calls).toEqual([[{ fromBlock: 10n, toBlock: 20n }]]);
    expect(logs.every((log) => log.source === 'chain')).toBe(true);
    expect(logs).toHaveLength(11);
  });

  it('keeps each position once when both sources return it', async () => {
    const logs = await readStitched(
      { fromBlock: 10n, toBlock: 12n },
      11n,
      () => Promise.resolve([...logsIn({ fromBlock: 10n, toBlock: 12n }, 'index')]),
      (range) => Promise.resolve(logsIn(range, 'chain')),
    );
    expect(logs.map((log) => `${log.blockNumber}:${log.source}`)).toEqual([
      '10:index',
      '11:index',
      '12:index',
    ]);
  });
});

describe('mergeLogs', () => {
  it('sorts by block and log index and drops repeated positions', () => {
    const merged = mergeLogs(
      [
        { blockNumber: 5n, logIndex: 1 },
        { blockNumber: 4n, logIndex: 0 },
      ],
      [
        { blockNumber: 5n, logIndex: 0 },
        { blockNumber: 5n, logIndex: 1 },
      ],
    );
    expect(merged.map(logKey)).toEqual(['4:0', '5:0', '5:1']);
  });
});

describe('watchIndexedEvents', () => {
  it('subscribes to inserts of the game and hands over the decoded rows', () => {
    const { client, channels, removeChannel } = project();
    const onInsert = vi.fn();
    const stop = watchIndexedEvents(client, SCOPE, onInsert);
    const [channel] = channels;
    expect(channel?.filters).toEqual([
      { event: 'INSERT', schema: 'public', table: 'game_events', filter: `game=eq.${GAME_LOWER}` },
    ]);
    expect(channel?.subscribe).toHaveBeenCalledTimes(1);

    const handler = channel?.handlers[0];
    handler?.({ new: castRow(2_000, 3) });
    handler?.({ new: { ...castRow(2_001, 0), chain_id: 1 } });
    handler?.({ new: { ...castRow(2_002, 0), game: OTHER_GAME } });
    handler?.({ new: { ...castRow(2_003, 0), args: 'broken' } });
    expect(onInsert).toHaveBeenCalledTimes(1);
    expect(onInsert.mock.calls[0]?.[0]).toMatchObject({ blockNumber: 2_000n, logIndex: 3 });

    stop();
    stop();
    expect(removeChannel).toHaveBeenCalledTimes(1);
    expect(removeChannel).toHaveBeenCalledWith(channel);
  });
});

describe('retainLiveEvents', () => {
  it('shares one subscription, debounces notices, and ends with the last user', async () => {
    vi.useFakeTimers();
    const { client, channels, removeChannel } = project();
    const onChange = vi.fn();
    const releaseA = retainLiveEvents(client, SCOPE, onChange, 500);
    const releaseB = retainLiveEvents(client, SCOPE, vi.fn(), 500);
    expect(channels).toHaveLength(1);

    const handler = channels[0]?.handlers[0];
    handler?.({ new: castRow(2_000, 0) });
    handler?.({ new: castRow(2_000, 1) });
    handler?.({ new: castRow(2_001, 0) });
    await vi.advanceTimersByTimeAsync(500);
    expect(onChange).toHaveBeenCalledTimes(1);

    releaseA();
    releaseA();
    expect(removeChannel).not.toHaveBeenCalled();
    handler?.({ new: castRow(2_002, 0) });
    releaseB();
    expect(removeChannel).toHaveBeenCalledTimes(1);
    // A notice pending when the last user left is dropped.
    await vi.advanceTimersByTimeAsync(500);
    expect(onChange).toHaveBeenCalledTimes(1);

    // A new user after that opens a new subscription.
    const releaseC = retainLiveEvents(client, SCOPE, onChange, 500);
    expect(channels).toHaveLength(2);
    releaseC();
  });

  it('keeps one subscription per season instance', () => {
    const { client, channels } = project();
    const releaseLive = retainLiveEvents(client, SCOPE, vi.fn());
    const releaseShowcase = retainLiveEvents(client, { ...SCOPE, game: OTHER_GAME }, vi.fn());
    expect(channels.map((channel) => channel.name)).toEqual([
      `deeppull-game-events:${SCOPE.chainId}:${GAME_LOWER}`,
      `deeppull-game-events:${SCOPE.chainId}:${OTHER_GAME}`,
    ]);
    releaseLive();
    releaseShowcase();
  });
});
