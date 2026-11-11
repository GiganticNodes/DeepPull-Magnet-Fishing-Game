import { lakeById, type LakeId } from '@deeppull/game-data';
import { useQuery, useQueryClient } from '@tanstack/react-query';

import { MIN_BLOCK_SECONDS, SHARED_LAKE_REFRESH_MS } from '../app/config.ts';
import { useGame } from '../app/GameContext.tsx';
import { cooldownWindowBlocks, lastCastTimes } from './cooldowns.ts';

const NO_COOLDOWNS: ReadonlyMap<number, number> = new Map();

/** The first element of the query keys of this hook, for invalidation after a cast. */
export const COOLDOWNS_QUERY_KEY = 'cooldowns';

/**
 * When each cell of a lake was last cast, for the cells cast within the cooldown. A private
 * lake has one lakebed per player, so only the casts of the wallet count there; the shared
 * lake counts the casts of everybody. The source is the public `Cast` event.
 *
 * @returns Cell index to the timestamp of its last cast, in seconds.
 */
export function useCooldowns(lakeId: LakeId, wallet: `0x${string}`): ReadonlyMap<number, number> {
  const { client, instance, network } = useGame();
  const queryClient = useQueryClient();
  const shared = lakeById(lakeId).shared;

  const cooldowns = useQuery({
    queryKey: [COOLDOWNS_QUERY_KEY, instance.game, lakeId, shared ? 'shared' : wallet],
    queryFn: async () => {
      const latest = await client.publicClient.getBlockNumber();
      const window = BigInt(cooldownWindowBlocks(MIN_BLOCK_SECONDS[network.name]));
      const deployBlock = BigInt(instance.deployBlock);
      const earliest = latest > window ? latest - window : 0n;
      const logs = await client.publicClient.getContractEvents({
        ...client.contract,
        eventName: 'Cast',
        ...(shared ? {} : { args: { player: wallet } }),
        fromBlock: earliest > deployBlock ? earliest : deployBlock,
        toBlock: latest,
        strict: true,
      });
      const here = logs.filter((log) => log.args.lakeId === lakeId);

      // A block never changes its timestamp, so each one is read once.
      const blockTime = (blockNumber: bigint): Promise<number> =>
        queryClient.query({
          queryKey: ['block-time', instance.chainId, blockNumber.toString()],
          queryFn: async () => {
            const block = await client.publicClient.getBlock({ blockNumber });
            return Number(block.timestamp);
          },
          staleTime: 'static',
        });
      const sightings = await Promise.all(
        here.map(async (log) => ({
          cell: log.args.cellIndex,
          at: await blockTime(log.blockNumber),
        })),
      );
      return lastCastTimes(sightings);
    },
    refetchInterval: shared ? SHARED_LAKE_REFRESH_MS : false,
  });

  return cooldowns.data ?? NO_COOLDOWNS;
}
