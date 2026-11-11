import type { deepPullGameAbi } from '@deeppull/fhe-client';
import {
  keepPreviousData,
  useQuery,
  useQueryClient,
  type QueryClient,
} from '@tanstack/react-query';
import { useMemo } from 'react';
import type { ContractEventArgs, ContractEventName, GetContractEventsReturnType } from 'viem';

import { LOG_CHUNK_BLOCKS } from '../app/config.ts';
import { useGame, type Game } from '../app/GameContext.tsx';
import { mapWithLimit } from '../lib/map-limit.ts';

/**
 * Public events of the game, read in block chunks. A public RPC endpoint answers a log query
 * for a limited block range only, and a 30 day season on Sepolia spans about 216,000 blocks.
 * Finished chunks and block times never change, so each is read once per visit and kept for
 * the whole visit.
 */

type GameAbi = typeof deepPullGameAbi;

export type GameEventName = ContractEventName<GameAbi>;

/** One event of the game, oldest first in every list. */
export type GameLog<TName extends GameEventName> = GetContractEventsReturnType<
  GameAbi,
  TName,
  true
>[number];

/** One event of the game with the timestamp of its block. */
export type TimedLog<TName extends GameEventName> = GameLog<TName> & { readonly time: number };

export interface BlockRange {
  readonly fromBlock: bigint;
  readonly toBlock: bigint;
}

/** Block times read at the same time. */
const BLOCK_TIME_LANES = 6;

/** Tries of one read of a chunk or a block before the list it belongs to fails. */
const READ_RETRIES = 3;

/**
 * Splits a block range into chunks of `size` blocks. The chunks start at `from` and at every
 * multiple of `size` after it, so the same chunks come back on every refresh.
 *
 * @param size Blocks per chunk. Undefined: the whole range in one query.
 */
export function blockChunks(from: bigint, to: bigint, size: bigint | undefined): BlockRange[] {
  if (to < from) return [];
  if (size === undefined) return [{ fromBlock: from, toBlock: to }];
  if (size <= 0n) throw new RangeError('A chunk holds at least one block.');
  const chunks: BlockRange[] = [];
  for (let start = from; start <= to; start += size) {
    const end = start + size - 1n;
    chunks.push({ fromBlock: start, toBlock: end > to ? to : end });
  }
  return chunks;
}

/** The timestamp of a block in seconds. A block never changes it, so each is read once. */
export function blockTime(
  game: Pick<Game, 'client' | 'instance'>,
  queryClient: QueryClient,
  blockNumber: bigint,
): Promise<number> {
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
  const { client, instance, network } = game;
  const from = options.fromBlock ?? BigInt(instance.deployBlock);
  const filter = argsKey(args);

  const events = useQuery({
    queryKey: [
      'events',
      instance.chainId,
      instance.game,
      eventName,
      filter,
      from.toString(),
      timed ? 'timed' : 'plain',
    ],
    queryFn: async (): Promise<TLog[]> => {
      const size = LOG_CHUNK_BLOCKS[network.name];
      const latest = await client.publicClient.getBlockNumber();
      const read = (range: BlockRange) =>
        client.publicClient.getContractEvents({
          ...client.contract,
          eventName,
          args,
          ...range,
          strict: true,
        }) as Promise<GameLog<TName>[]>;

      const logs: GameLog<TName>[] = [];
      // Chunks are read one after the other: a public endpoint limits the request rate too.
      for (const range of blockChunks(from, latest, size)) {
        const finished = size !== undefined && range.toBlock - range.fromBlock + 1n === size;
        const chunk = finished
          ? await queryClient.query({
              queryKey: [
                'event-chunk',
                instance.chainId,
                instance.game,
                eventName,
                filter,
                range.fromBlock.toString(),
              ],
              queryFn: () => read(range),
              staleTime: 'static',
              gcTime: Infinity,
              retry: READ_RETRIES,
            })
          : await read(range);
        logs.push(...chunk);
      }
      return finish(logs, game, queryClient);
    },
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
