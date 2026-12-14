import { deepPullGameAbi } from '@deeppull/fhe-client';
import type { RealtimeChannel, SupabaseClient } from '@supabase/supabase-js';
import { getAddress, isAddress, isHex, type Address, type Hex } from 'viem';

import type { BlockRange } from './log-pager.ts';

/**
 * Public events of the game from the Supabase index (docs/adr/0024-hybrid-supabase.md). The
 * index is a copy of the chain's logs that an Edge Function keeps current; the chain stays the
 * only source of truth. A reader trusts the index for `[from_block, last_block]` of its cursor
 * and reads newer blocks from the chain, so every list sees the same events whichever source
 * served them. The index holds public events only: nothing confidential passes through here.
 *
 * Every read is best effort. A missing cursor, a cursor that does not cover the deployment, an
 * error, a malformed row, or a request slower than the timeout makes the read fail, and the
 * caller reads the chain as if the index did not exist.
 */

/** The longest wait for one request to the index before the chain is read instead. */
export const INDEX_TIMEOUT_MS = 5_000;

/** Rows asked for per request. The project may return fewer: paging stops on an empty page. */
export const INDEX_PAGE_ROWS = 1_000;

/** After the index failed or had no usable cursor, how long it is left alone. */
export const INDEX_RETRY_AFTER_MS = 60_000;

/** The season instance an index read belongs to. */
export interface IndexScope {
  /** The EVM chain id, 11155111 on Sepolia. */
  readonly chainId: number;
  /** The game contract, in any letter case. */
  readonly game: string;
  /** The block that deployed the game: an index that starts later cannot be trusted. */
  readonly deployBlock: bigint;
}

/** Narrows an index read to some events, and optionally to the indexed `player` argument. */
export interface IndexFilter {
  readonly eventNames?: readonly string[];
  readonly player?: string;
}

/** One event as the index returns it, decoded into the shape `parseEventLogs` gives. */
export interface IndexedLog {
  readonly address: Address;
  readonly blockNumber: bigint;
  readonly logIndex: number;
  readonly transactionHash: Hex;
  readonly eventName: string;
  /** Decoded against the game's ABI: bigints, numbers, checksummed addresses, booleans. */
  readonly args: Readonly<Record<string, unknown>>;
  /** The timestamp of the block, in seconds. */
  readonly time: number;
}

/** A row of the index that does not decode against the game's ABI. */
export class IndexRowError extends Error {
  override readonly name = 'IndexRowError';
}

/** A request to the index that took longer than its timeout. */
export class IndexTimeoutError extends Error {
  override readonly name = 'IndexTimeoutError';
}

/** A request to the index that the project answered with an error. */
export class IndexRequestError extends Error {
  override readonly name = 'IndexRequestError';
}

interface AbiParam {
  readonly name: string;
  readonly type: string;
}

/** The arguments of every event of the game, by event name. */
const EVENT_INPUTS: ReadonlyMap<string, readonly AbiParam[]> = new Map(
  deepPullGameAbi.flatMap((item) =>
    item.type === 'event'
      ? [[item.name, item.inputs.map((input) => ({ name: input.name, type: input.type }))] as const]
      : [],
  ),
);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** An integer from a decimal string (how the index keeps bigints) or a safe JSON number. */
function integerOf(value: unknown, what: string): bigint {
  if (typeof value === 'string' && /^-?\d+$/.test(value)) return BigInt(value);
  if (typeof value === 'number' && Number.isSafeInteger(value)) return BigInt(value);
  if (typeof value === 'bigint') return value;
  throw new IndexRowError(`${what} is not an integer.`);
}

/**
 * One argument of an event, decoded as viem decodes it: integers up to 48 bits are numbers,
 * wider ones bigints, addresses checksummed.
 */
function decodeValue(type: string, value: unknown, what: string): unknown {
  if (type.endsWith('[]')) {
    if (!Array.isArray(value)) throw new IndexRowError(`${what} is not a list.`);
    const inner = type.slice(0, -2);
    return value.map((entry: unknown, index) => decodeValue(inner, entry, `${what}[${index}]`));
  }
  if (type === 'address') {
    if (typeof value !== 'string' || !isAddress(value, { strict: false })) {
      throw new IndexRowError(`${what} is not an address.`);
    }
    return getAddress(value);
  }
  if (type === 'bool') {
    if (typeof value !== 'boolean') throw new IndexRowError(`${what} is not a boolean.`);
    return value;
  }
  const integer = /^u?int(\d*)$/.exec(type);
  if (integer !== null) {
    const bits = integer[1] === undefined || integer[1] === '' ? 256 : Number(integer[1]);
    const decoded = integerOf(value, what);
    return bits > 48 ? decoded : Number(decoded);
  }
  if (type === 'string') {
    if (typeof value !== 'string') throw new IndexRowError(`${what} is not a string.`);
    return value;
  }
  if (/^bytes\d*$/.test(type)) {
    if (typeof value !== 'string' || !isHex(value)) throw new IndexRowError(`${what} is not hex.`);
    return value.toLowerCase();
  }
  throw new IndexRowError(`${what} has the unsupported type ${type}.`);
}

/** The arguments of an event row, decoded against the ABI of the event. */
function decodeArgs(eventName: string, args: unknown): Record<string, unknown> {
  const inputs = EVENT_INPUTS.get(eventName);
  if (inputs === undefined) throw new IndexRowError(`${eventName} is not an event of the game.`);
  if (!isRecord(args)) throw new IndexRowError(`The arguments of ${eventName} are not an object.`);
  const decoded: Record<string, unknown> = {};
  for (const input of inputs) {
    if (!(input.name in args)) throw new IndexRowError(`${eventName} has no ${input.name}.`);
    decoded[input.name] = decodeValue(input.type, args[input.name], `${eventName}.${input.name}`);
  }
  return decoded;
}

/** A block time of the index (`timestamptz` as ISO text, or seconds) in whole seconds. */
function secondsOf(value: unknown): number {
  if (typeof value === 'number' && Number.isFinite(value)) return Math.floor(value);
  if (typeof value === 'string') {
    const ms = Date.parse(value);
    if (Number.isFinite(ms)) return Math.floor(ms / 1_000);
  }
  throw new IndexRowError('block_time is not a time.');
}

/**
 * A row of `game_events` as the event the chain would have given. Throws `IndexRowError` for a
 * row that does not decode, so a damaged index is never half trusted.
 */
export function rowToLog(row: unknown, game: string): IndexedLog {
  if (!isRecord(row)) throw new IndexRowError('The row is not an object.');
  const eventName = row.event_name;
  if (typeof eventName !== 'string') throw new IndexRowError('event_name is missing.');
  const txHash = row.tx_hash;
  if (typeof txHash !== 'string' || !isHex(txHash) || txHash.length !== 66) {
    throw new IndexRowError('tx_hash is not a transaction hash.');
  }
  const blockNumber = integerOf(row.block_number, 'block_number');
  const logIndex = Number(integerOf(row.log_index, 'log_index'));
  if (blockNumber < 0n || logIndex < 0) throw new IndexRowError('The log position is negative.');
  return {
    address: getAddress(game),
    blockNumber,
    logIndex,
    transactionHash: txHash.toLowerCase() as Hex,
    eventName,
    args: decodeArgs(eventName, row.args),
    time: secondsOf(row.block_time),
  };
}

/** A position in the chain, the key of a log: no two logs share one. */
export interface LogPosition {
  readonly blockNumber: bigint | null;
  readonly logIndex?: number | null;
}

/** The key of a log: its block and its index in the block. */
export function logKey(log: LogPosition): string {
  return `${String(log.blockNumber)}:${String(log.logIndex ?? -1)}`;
}

function comparePositions(a: LogPosition, b: LogPosition): number {
  const blockA = a.blockNumber ?? -1n;
  const blockB = b.blockNumber ?? -1n;
  if (blockA !== blockB) return blockA < blockB ? -1 : 1;
  return (a.logIndex ?? -1) - (b.logIndex ?? -1);
}

/** Logs of several reads as one list, oldest first, each position once (the first one wins). */
export function mergeLogs<T extends LogPosition>(...lists: readonly (readonly T[])[]): T[] {
  const seen = new Set<string>();
  const merged: T[] = [];
  for (const list of lists) {
    for (const log of list) {
      const key = logKey(log);
      if (seen.has(key)) continue;
      seen.add(key);
      merged.push(log);
    }
  }
  return merged.sort(comparePositions);
}

/**
 * The logs of a block range from the index where it covers the range, and from the chain for
 * the rest. When the index read fails the whole range is read from the chain, so a partial
 * index read never leaves a gap.
 *
 * @param coveredTo The last block the index may be trusted for, or undefined for no index.
 */
export async function readStitched<T extends LogPosition>(
  range: BlockRange,
  coveredTo: bigint | undefined,
  fromIndex: (range: BlockRange) => Promise<readonly T[]>,
  fromChain: (range: BlockRange) => Promise<readonly T[]>,
): Promise<T[]> {
  if (coveredTo === undefined || coveredTo < range.fromBlock) {
    return mergeLogs(await fromChain(range));
  }
  const indexTo = coveredTo < range.toBlock ? coveredTo : range.toBlock;
  let indexed: readonly T[];
  try {
    indexed = await fromIndex({ fromBlock: range.fromBlock, toBlock: indexTo });
  } catch {
    return mergeLogs(await fromChain(range));
  }
  const rest =
    indexTo < range.toBlock
      ? await fromChain({ fromBlock: indexTo + 1n, toBlock: range.toBlock })
      : [];
  return mergeLogs(indexed, rest);
}

/** Runs one request with a timeout. The request is aborted when the time is up. */
async function withTimeout<R>(
  ms: number,
  run: (signal: AbortSignal) => PromiseLike<R>,
): Promise<R> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      reject(new IndexTimeoutError(`The index did not answer within ${ms} ms.`));
    }, ms);
  });
  try {
    return await Promise.race([Promise.resolve(run(controller.signal)), timeout]);
  } finally {
    clearTimeout(timer);
  }
}

/** The answer of one request: rows or an error, as supabase-js gives it. */
interface Answer {
  readonly data: unknown;
  readonly error: unknown;
}

function rowsOf(answer: Answer, what: string): unknown {
  if (answer.error !== null && answer.error !== undefined) {
    throw new IndexRequestError(`The index refused the ${what} request.`);
  }
  return answer.data;
}

export interface EventIndexOptions {
  readonly timeoutMs?: number;
  readonly pageRows?: number;
  readonly retryAfterMs?: number;
  /** The clock, in milliseconds. Tests pass their own. */
  readonly now?: () => number;
}

/** The index of one season instance. */
export interface EventIndex {
  /**
   * The blocks the index may be trusted for, from the deployment block on, or undefined when it
   * cannot be used now (no cursor, a cursor that does not cover the deployment, a recent
   * failure). Throws when the request fails.
   */
  readonly coverage: () => Promise<BlockRange | undefined>;
  /** Every indexed event of a block range, oldest first. Throws when any page fails. */
  readonly read: (range: BlockRange, filter?: IndexFilter) => Promise<IndexedLog[]>;
}

/** The index of a season instance in the game's Supabase project. */
export function createEventIndex(
  client: SupabaseClient,
  scope: IndexScope,
  options: EventIndexOptions = {},
): EventIndex {
  const timeoutMs = options.timeoutMs ?? INDEX_TIMEOUT_MS;
  const pageRows = options.pageRows ?? INDEX_PAGE_ROWS;
  const retryAfterMs = options.retryAfterMs ?? INDEX_RETRY_AFTER_MS;
  const now = options.now ?? Date.now;
  const game = scope.game.toLowerCase();
  /** Until when the index is left alone after a failure or an unusable cursor. */
  let restUntil = 0;

  const rest = (): void => {
    restUntil = now() + retryAfterMs;
  };

  /** Runs a request; any failure puts the index to rest. */
  const guarded = async <R>(run: () => Promise<R>): Promise<R> => {
    try {
      return await run();
    } catch (error) {
      rest();
      throw error;
    }
  };

  const coverage = (): Promise<BlockRange | undefined> =>
    guarded(async () => {
      if (now() < restUntil) return undefined;
      const answer: Answer = await withTimeout(timeoutMs, (signal) =>
        client
          .from('index_cursor')
          .select('from_block,last_block')
          .eq('chain_id', scope.chainId)
          .eq('game', game)
          .abortSignal(signal)
          .maybeSingle(),
      );
      const cursor = rowsOf(answer, 'cursor');
      if (cursor === null || cursor === undefined) {
        rest();
        return undefined;
      }
      if (!isRecord(cursor)) throw new IndexRowError('The cursor is not an object.');
      const fromBlock = integerOf(cursor.from_block, 'from_block');
      const lastBlock = integerOf(cursor.last_block, 'last_block');
      // An index that starts after the deployment misses events; one that ends before it is of
      // an older deployment at the same address, or has read nothing yet.
      if (fromBlock > scope.deployBlock || lastBlock < scope.deployBlock) {
        rest();
        return undefined;
      }
      return { fromBlock: scope.deployBlock, toBlock: lastBlock };
    });

  const readPage = async (
    range: BlockRange,
    filter: IndexFilter,
    after: IndexedLog | undefined,
  ): Promise<unknown> => {
    const answer: Answer = await withTimeout(timeoutMs, (signal) => {
      let query = client
        .from('game_events')
        .select('block_number,log_index,tx_hash,block_time,event_name,player,args')
        .eq('chain_id', scope.chainId)
        .eq('game', game)
        .gte('block_number', range.fromBlock.toString())
        .lte('block_number', range.toBlock.toString());
      if (filter.eventNames !== undefined) query = query.in('event_name', [...filter.eventNames]);
      if (filter.player !== undefined) query = query.eq('player', filter.player.toLowerCase());
      if (after !== undefined) {
        const block = after.blockNumber.toString();
        query = query.or(
          `block_number.gt.${block},and(block_number.eq.${block},log_index.gt.${after.logIndex})`,
        );
      }
      return query
        .order('block_number', { ascending: true })
        .order('log_index', { ascending: true })
        .limit(pageRows)
        .abortSignal(signal);
    });
    return rowsOf(answer, 'event');
  };

  const read = (range: BlockRange, filter: IndexFilter = {}): Promise<IndexedLog[]> =>
    guarded(async () => {
      const logs: IndexedLog[] = [];
      if (range.toBlock < range.fromBlock) return logs;
      if (filter.eventNames?.length === 0) return logs;
      for (;;) {
        const rows = await readPage(range, filter, logs.at(-1));
        if (!Array.isArray(rows)) throw new IndexRowError('The events are not a list.');
        if (rows.length === 0) return logs;
        for (const row of rows) {
          const log = rowToLog(row, game);
          const previous = logs.at(-1);
          // Pages are asked for in log order: anything else is a broken answer, not a gap to
          // paper over.
          if (previous !== undefined && comparePositions(previous, log) >= 0) {
            throw new IndexRowError('The index returned events out of order.');
          }
          if (log.blockNumber < range.fromBlock || log.blockNumber > range.toBlock) {
            throw new IndexRowError('The index returned an event outside the range.');
          }
          logs.push(log);
        }
      }
    });

  return { coverage, read };
}

/** How long realtime notices are gathered before the lists refresh once, in milliseconds. */
export const LIVE_DEBOUNCE_MS = 500;

/**
 * Subscribes to the events the indexer adds for a season instance (Supabase Realtime
 * `postgres_changes` inserts on `game_events`). Rows that do not decode are ignored: a notice
 * only makes the lists read sooner, it never adds an event by itself.
 *
 * @returns A function that ends the subscription.
 */
export function watchIndexedEvents(
  client: SupabaseClient,
  scope: Pick<IndexScope, 'chainId' | 'game'>,
  onInsert: (log: IndexedLog) => void,
): () => void {
  const game = scope.game.toLowerCase();
  const channel: RealtimeChannel = client
    .channel(`deeppull-game-events:${scope.chainId}:${game}`)
    .on(
      'postgres_changes',
      { event: 'INSERT', schema: 'public', table: 'game_events', filter: `game=eq.${game}` },
      (payload) => {
        const row: unknown = payload.new;
        if (!isRecord(row) || row.chain_id !== scope.chainId || row.game !== game) return;
        let log: IndexedLog;
        try {
          log = rowToLog(row, game);
        } catch {
          return;
        }
        onInsert(log);
      },
    )
    .subscribe();
  let open = true;
  return () => {
    if (!open) return;
    open = false;
    void client.removeChannel(channel).catch(() => undefined);
  };
}

interface LiveEntry {
  users: number;
  readonly stop: () => void;
}

const liveEntries = new Map<string, LiveEntry>();

/**
 * Keeps one realtime subscription per season instance for every user of it, and calls
 * `onChange` at most once per `debounceMs` while inserts arrive. The subscription ends when its
 * last user releases it.
 *
 * @param onChange Taken from the first user; later users share it.
 * @returns A function that releases this use. Calling it twice releases once.
 */
export function retainLiveEvents(
  client: SupabaseClient,
  scope: Pick<IndexScope, 'chainId' | 'game'>,
  onChange: () => void,
  debounceMs: number = LIVE_DEBOUNCE_MS,
): () => void {
  const key = `${scope.chainId}:${scope.game.toLowerCase()}`;
  let entry = liveEntries.get(key);
  if (entry === undefined) {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const stopWatch = watchIndexedEvents(client, scope, () => {
      if (timer !== undefined) return;
      timer = setTimeout(() => {
        timer = undefined;
        onChange();
      }, debounceMs);
    });
    entry = {
      users: 0,
      stop: () => {
        clearTimeout(timer);
        stopWatch();
      },
    };
    liveEntries.set(key, entry);
  }
  const retained = entry;
  retained.users += 1;
  let released = false;
  return () => {
    if (released) return;
    released = true;
    retained.users -= 1;
    if (retained.users === 0) {
      retained.stop();
      if (liveEntries.get(key) === retained) liveEntries.delete(key);
    }
  };
}
