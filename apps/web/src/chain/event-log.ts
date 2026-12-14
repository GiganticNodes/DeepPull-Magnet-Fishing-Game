import { deepPullGameAbi } from '@deeppull/fhe-client';
import {
  keepPreviousData,
  useQuery,
  useQueryClient,
  type QueryClient,
} from '@tanstack/react-query';
import { useEffect, useMemo } from 'react';
import {
  parseEventLogs,
  type ContractEventArgs,
  type ContractEventName,
  type GetContractEventsReturnType,
} from 'viem';

import { LOG_PAGE_BLOCKS, LOG_SETTLE_BLOCKS } from '../app/config.ts';
import { useGame, type Game } from '../app/GameContext.tsx';
import { cloudClient } from '../cloud/client.ts';
import { mapWithLimit } from '../lib/map-limit.ts';
import {
  createEventIndex,
  retainLiveEvents,
  type EventIndex,
  type IndexedLog,
} from './indexed-events.ts';
import { createLogScanner, type LogScanner, type SeededLogs } from './log-scanner.ts';
import { SpanGovernor, type BlockRange } from './log-pager.ts';

/**
 * Public events of the game. Every list filters one scan of the game's logs
 * (`log-scanner.ts`): the blocks since the deployment are read once per visit, page by page
 * within what the RPC endpoint accepts (`log-pager.ts`), and each refresh reads only the
 * blocks added since. Block times never change, so each is read once per visit.
 *
 * When the game's Supabase project indexes the season (docs/adr/0024-hybrid-supabase.md), the
 * scan takes the blocks the index covers from it, with their block times, and reads only newer
 * blocks from the chain; realtime notices of new rows refresh the lists without waiting for
 * the next poll. Without a project, or when the index fails, everything comes from the chain.
 */

export type { BlockRange };

type GameAbi = typeof deepPullGameAbi;

export type GameEventName = ContractEventName<GameAbi>;

/**
 * One event of the game, oldest first in every list: the fields both the chain and the index
 * give (the index keeps no block hash, topics, or data).
 */
export type GameLog<TName extends GameEventName> = Pick<
  GetContractEventsReturnType<GameAbi, TName, true>[number],
  'address' | 'args' | 'blockNumber' | 'eventName' | 'logIndex' | 'transactionHash'
>;

/** One event of the game with the timestamp of its block. */
export type TimedLog<TName extends GameEventName> = GameLog<TName> & { readonly time: number };

/** Any event of the game, as the scan holds it. */
type AnyGameLog = GameLog<GameEventName>;

/** Block times read at the same time. */
const BLOCK_TIME_LANES = 6;

/** Tries of one read of a block before the list it belongs to fails. */
const READ_RETRIES = 3;

/** Tries of a list after its scan failed: the scan itself tries every page a few times. */
const LIST_RETRIES = 1;

/** The page sizes one RPC endpoint accepts, shared by every log read of the client. */
const governors = new WeakMap<Game['client'], SpanGovernor>();

/** The scan of the game's logs, one per client. */
const scanners = new WeakMap<Game['client'], LogScanner<AnyGameLog>>();

/** The Supabase index of the game, one per client; null when no project is configured. */
const indexes = new WeakMap<Game['client'], EventIndex | null>();

/** Settled blocks a sync must be behind before it asks the index rather than the chain. */
const INDEX_SEED_MIN_BLOCKS = 50n;

/** Block times the index served, by chain id and block number. A block never changes it. */
const indexedBlockTimes = new Map<string, number>();

function blockTimeKey(chainId: number, blockNumber: bigint): string {
  return `${chainId}:${blockNumber.toString()}`;
}

/**
 * Events of the index as the scan holds them. `rowToLog` decoded every argument against the
 * game's ABI, so each has the arguments its event name promises.
 */
export function indexedGameLogs(chainId: number, logs: readonly IndexedLog[]): AnyGameLog[] {
  return logs.map((log) => {
    indexedBlockTimes.set(blockTimeKey(chainId, log.blockNumber), log.time);
    const event = {
      address: log.address,
      blockNumber: log.blockNumber,
      logIndex: log.logIndex,
      transactionHash: log.transactionHash,
      eventName: log.eventName,
      args: log.args,
    };
    return event as unknown as AnyGameLog;
  });
}

/** The Supabase index of the season instance, or undefined when no project is configured. */
export function gameIndex(game: Pick<Game, 'client' | 'instance'>): EventIndex | undefined {
  let index = indexes.get(game.client);
  if (index === undefined) {
    const cloud = cloudClient();
    index =
      cloud === undefined
        ? null
        : createEventIndex(cloud, {
            chainId: game.instance.chainId,
            game: game.instance.game,
            deployBlock: BigInt(game.instance.deployBlock),
          });
    indexes.set(game.client, index);
  }
  return index ?? undefined;
}

/**
 * The settled logs of a range the index covers, or undefined when it covers none of it. Throws
 * when the index fails: the scan then reads the chain.
 */
export async function seedFromIndex(
  index: EventIndex,
  chainId: number,
  range: BlockRange,
): Promise<SeededLogs<AnyGameLog> | undefined> {
  const coverage = await index.coverage();
  if (coverage === undefined || coverage.fromBlock > range.fromBlock) return undefined;
  const toBlock = coverage.toBlock < range.toBlock ? coverage.toBlock : range.toBlock;
  if (toBlock < range.fromBlock) return undefined;
  const logs = await index.read({ fromBlock: range.fromBlock, toBlock });
  return { logs: indexedGameLogs(chainId, logs), toBlock };
}

/** The page size governor of the client's RPC endpoint. */
export function logGovernor(game: Pick<Game, 'client' | 'network'>): SpanGovernor {
  let governor = governors.get(game.client);
  if (governor === undefined) {
    governor = new SpanGovernor(LOG_PAGE_BLOCKS[game.network.name]);
    governors.set(game.client, governor);
  }
  return governor;
}

/** The scan of every log of the season instance, shared by all event lists. */
export function gameLogs(
  game: Pick<Game, 'client' | 'instance' | 'network'>,
): LogScanner<AnyGameLog> {
  let scanner = scanners.get(game.client);
  if (scanner === undefined) {
    const { client } = game;
    const index = gameIndex(game);
    scanner = createLogScanner<AnyGameLog>({
      fromBlock: BigInt(game.instance.deployBlock),
      // Uncached: a refresh right after a move must see the block that holds it.
      latest: () => client.publicClient.getBlockNumber({ cacheTime: 0 }),
      read: async (page) => {
        const logs = await client.publicClient.getLogs({
          address: client.contract.address,
          ...page,
        });
        return parseEventLogs({ abi: deepPullGameAbi, logs, strict: true });
      },
      governor: logGovernor(game),
      settleBlocks: LOG_SETTLE_BLOCKS,
      ...(index === undefined
        ? {}
        : {
            seed: (range: BlockRange) => seedFromIndex(index, game.instance.chainId, range),
            seedMinBlocks: INDEX_SEED_MIN_BLOCKS,
          }),
    });
    scanners.set(game.client, scanner);
  }
  return scanner;
}

/** A value of an event argument as it compares: addresses and hex without their letter case. */
function comparable(value: unknown): string {
  return typeof value === 'string' ? value.toLowerCase() : String(value);
}

/**
 * True when a log carries the indexed arguments a list filters by. An argument given as a list
 * matches any of its values; an undefined argument matches anything, as in a log query.
 */
export function matchesArgs(log: { readonly args: unknown }, args: unknown): boolean {
  if (typeof args !== 'object' || args === null) return true;
  const actual = (log.args ?? {}) as Record<string, unknown>;
  return Object.entries(args as Record<string, unknown>).every(([key, wanted]) => {
    if (wanted === undefined || wanted === null) return true;
    const options: readonly unknown[] = Array.isArray(wanted) ? wanted : [wanted];
    const value = comparable(actual[key]);
    return options.some((option) => comparable(option) === value);
  });
}

/** The logs of one event from the scan, at or after `fromBlock`, oldest first. */
export function eventsOf<TName extends GameEventName>(
  logs: readonly AnyGameLog[],
  eventName: TName,
  args: unknown,
  fromBlock: bigint,
): GameLog<TName>[] {
  return logs.filter(
    (log) => log.eventName === eventName && log.blockNumber >= fromBlock && matchesArgs(log, args),
  ) as GameLog<TName>[];
}

/** The timestamp of a block in seconds. A block never changes it, so each is read once. */
export function blockTime(
  game: Pick<Game, 'client' | 'instance'>,
  queryClient: QueryClient,
  blockNumber: bigint,
): Promise<number> {
  const indexed = indexedBlockTimes.get(blockTimeKey(game.instance.chainId, blockNumber));
  if (indexed !== undefined) return Promise.resolve(indexed);
  return queryClient.query({
    queryKey: ['block-time', game.instance.chainId, blockNumber.toString()],
    queryFn: async () => {
      const block = await game.client.publicClient.getBlock({ blockNumber });
      return Number(block.timestamp);
    },
    staleTime: 'static',
    gcTime: Infinity,
    retry: READ_RETRIES,
  });
}

/** The timestamps of blocks, each block read once, a few at a time. */
export async function blockTimes(
  game: Pick<Game, 'client' | 'instance'>,
  queryClient: QueryClient,
  blocks: readonly bigint[],
): Promise<Map<bigint, number>> {
  const times = new Map<bigint, number>();
  await mapWithLimit([...new Set(blocks)], BLOCK_TIME_LANES, async (block) => {
    times.set(block, await blockTime(game, queryClient, block));
  });
  return times;
}

/** A query key part for event arguments. Addresses compare without their letter case. */
function argsKey(args: unknown): string {
  return JSON.stringify(args ?? {}, (_, value: unknown) =>
    typeof value === 'bigint'
      ? value.toString()
      : typeof value === 'string'
        ? value.toLowerCase()
        : value,
  );
}

export interface ContractEventsOptions {
  /** First block to read. Default: the deployment block of the season. */
  readonly fromBlock?: bigint;
  /** Milliseconds between two reads of new blocks. Default: no polling. */
  readonly refetchInterval?: number | false;
  /** False to read nothing. Default: true. */
  readonly enabled?: boolean;
}

/** The events of one kind and their status. `logs` is undefined until the first read worked. */
export interface EventList<TLog> {
  readonly logs: readonly TLog[] | undefined;
  readonly isError: boolean;
}

/** The first elements of the query keys of every event list of a season instance. */
export function eventsQueryKey(chainId: number, game: string): readonly unknown[] {
  return ['events', chainId, game];
}

/**
 * While mounted, realtime notices of new indexed events refresh every event list of the season
 * at once. One subscription serves every list; without a project nothing is subscribed and the
 * lists keep their polling.
 */
function useLiveEvents(chainId: number, game: string, queryClient: QueryClient): void {
  useEffect(() => {
    const cloud = cloudClient();
    if (cloud === undefined) return undefined;
    return retainLiveEvents(cloud, { chainId, game }, () => {
      void queryClient.invalidateQueries({ queryKey: eventsQueryKey(chainId, game) });
    });
  }, [chainId, game, queryClient]);
}

function useEventQuery<TName extends GameEventName, TLog>(
  eventName: TName,
  args: ContractEventArgs<GameAbi, TName> | undefined,
  options: ContractEventsOptions,
  timed: boolean,
  finish: (
    logs: GameLog<TName>[],
    game: Game,
    queryClient: QueryClient,
  ) => Promise<TLog[]> | TLog[],
): EventList<TLog> {
  const game = useGame();
  const queryClient = useQueryClient();
  const { instance } = game;
  const from = options.fromBlock ?? BigInt(instance.deployBlock);
  const filter = argsKey(args);
  useLiveEvents(instance.chainId, instance.game, queryClient);

  const events = useQuery({
    queryKey: [
      ...eventsQueryKey(instance.chainId, instance.game),
      eventName,
      filter,
      from.toString(),
      timed ? 'timed' : 'plain',
    ],
    queryFn: async (): Promise<TLog[]> => {
      const logs = eventsOf(await gameLogs(game).sync(), eventName, args, from);
      return finish(logs, game, queryClient);
    },
    retry: LIST_RETRIES,
    refetchInterval: options.refetchInterval ?? false,
    enabled: options.enabled ?? true,
  });

  return { logs: events.data, isError: events.isError };
}

/**
 * Every event of one kind since the season was deployed (or since `fromBlock`), oldest first,
 * without block times. Use it for long lists, and read the times that matter with
 * `useBlockTimes`.
 *
 * @param args Indexed arguments to filter by, for example `{ player: wallet }`.
 */
export function useContractLogs<TName extends GameEventName>(
  eventName: TName,
  args?: ContractEventArgs<GameAbi, TName>,
  options: ContractEventsOptions = {},
): EventList<GameLog<TName>> {
  return useEventQuery(eventName, args, options, false, (logs) => logs);
}

/**
 * Every event of one kind since the season was deployed (or since `fromBlock`), oldest first,
 * with block timestamps. Every distinct block is read once, so keep it for lists that stay
 * short: registrations, purchases, exhibits, map uses.
 *
 * @param args Indexed arguments to filter by, for example `{ player: wallet }`.
 */
export function useContractEvents<TName extends GameEventName>(
  eventName: TName,
  args?: ContractEventArgs<GameAbi, TName>,
  options: ContractEventsOptions = {},
): EventList<TimedLog<TName>> {
  return useEventQuery(eventName, args, options, true, async (logs, game, queryClient) => {
    const times = await blockTimes(
      game,
      queryClient,
      logs.map((log) => log.blockNumber),
    );
    return logs.map((log) => ({ ...log, time: times.get(log.blockNumber) ?? 0 }));
  });
}

/**
 * The timestamps of some blocks. While new blocks are read, the times read before stay
 * available, so a list that grows does not flicker back to loading.
 */
export function useBlockTimes(
  blocks: readonly bigint[],
  enabled = true,
): { readonly times: ReadonlyMap<bigint, number> | undefined; readonly isError: boolean } {
  const game = useGame();
  const queryClient = useQueryClient();
  const sorted = useMemo(
    () => [...new Set(blocks)].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)),
    [blocks],
  );
  const query = useQuery({
    queryKey: ['block-times', game.instance.chainId, sorted.map(String).join(',')],
    queryFn: () => blockTimes(game, queryClient, sorted),
    placeholderData: keepPreviousData,
    enabled,
  });
  return { times: query.data, isError: query.isError };
}
