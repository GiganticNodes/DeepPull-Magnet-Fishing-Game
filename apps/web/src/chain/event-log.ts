import type { deepPullGameAbi } from '@deeppull/fhe-client';
import { useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import type { ContractEventArgs, ContractEventName, GetContractEventsReturnType } from 'viem';

import { LOG_CHUNK_BLOCKS } from '../app/config.ts';
import { useGame, type Game } from '../app/GameContext.tsx';

/**
 * Public events of the game, read in block chunks. A public RPC endpoint answers a log query
 * for a limited block range only, and a 30 day season on Sepolia spans about 216,000 blocks.
 * Finished chunks never change, so each is read once per visit.
 */

type GameAbi = typeof deepPullGameAbi;

export type GameEventName = ContractEventName<GameAbi>;

/** One event of the game with the timestamp of its block. */
export type TimedLog<TName extends GameEventName> = GetContractEventsReturnType<
  GameAbi,
  TName,
  true
>[number] & { readonly time: number };

export interface BlockRange {
  readonly fromBlock: bigint;
  readonly toBlock: bigint;
}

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
  });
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

/**
 * Every event of one kind since the season was deployed (or since `fromBlock`), oldest first,
 * with block timestamps.
 *
 * @param args Indexed arguments to filter by, for example `{ player: wallet }`.
 */
export function useContractEvents<TName extends GameEventName>(
  eventName: TName,
  args?: ContractEventArgs<GameAbi, TName>,
  options: ContractEventsOptions = {},
): { readonly logs: readonly TimedLog<TName>[] | undefined; readonly isError: boolean } {
  const game = useGame();
  const queryClient = useQueryClient();
  const { client, instance, network } = game;
  const from = options.fromBlock ?? BigInt(instance.deployBlock);
  const filter = argsKey(args);

  const events = useQuery({
    queryKey: ['events', instance.chainId, instance.game, eventName, filter, from.toString()],
    queryFn: async (): Promise<TimedLog<TName>[]> => {
      const size = LOG_CHUNK_BLOCKS[network.name];
      const latest = await client.publicClient.getBlockNumber();
      const read = (range: BlockRange) =>
        client.publicClient.getContractEvents({
          ...client.contract,
          eventName,
          args,
          ...range,
          strict: true,
        }) as Promise<GetContractEventsReturnType<GameAbi, TName, true>>;

      const logs: GetContractEventsReturnType<GameAbi, TName, true>[number][] = [];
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
            })
          : await read(range);
        logs.push(...chunk);
      }
      return Promise.all(
        logs.map(async (log) => ({
          ...log,
          time: await blockTime(game, queryClient, log.blockNumber),
        })),
      );
    },
    refetchInterval: options.refetchInterval ?? false,
    enabled: options.enabled ?? true,
  });

  return { logs: events.data, isError: events.isError };
}
