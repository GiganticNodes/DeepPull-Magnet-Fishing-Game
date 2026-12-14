import { useQuery } from '@tanstack/react-query';

import { LOG_PAGE_BLOCKS, LOG_SETTLE_BLOCKS, MIN_BLOCK_SECONDS } from '../app/config.ts';
import { useGame } from '../app/GameContext.tsx';
import type { TripStart } from '../systems/world-sync.ts';
import { eventsOf, gameIndex, indexedGameLogs, logGovernor } from './event-log.ts';
import { readStitched } from './indexed-events.ts';
import { readLogPages, type BlockRange } from './log-pager.ts';
import {
  findTripStart,
  recentTripBlocks,
  searchRanges,
  type TripEventReader,
  type TripTarget,
} from './trip-start.ts';

/** Tries before the trip stays a guess. The events of a fresh trip may take a moment to show. */
const TRIP_START_RETRIES = 3;

/**
 * Where a trip under way began, read from the player's public events. One query per trip, run
 * only while `target` is set: the world asks only when it did not see the trip start. Blocks
 * the Supabase index covers are read from it, newer ones (or all, without an index) from the
 * chain.
 */
export function useTripStart(
  wallet: `0x${string}`,
  target: TripTarget | undefined,
): TripStart | undefined {
  const game = useGame();
  const { client, instance, network } = game;
  const query = useQuery({
    queryKey: [
      'trip-start',
      instance.chainId,
      instance.game,
      wallet,
      target?.to,
      target?.arrivalTime,
    ],
    queryFn: async (): Promise<TripStart> => {
      if (target === undefined) throw new Error('No trip to look up.');
      // Each range is read in pages the endpoint accepts.
      const governor = logGovernor(game);
      const latest = await client.publicClient.getBlockNumber();
      const index = gameIndex(game);
      const coverage =
        index === undefined ? undefined : await index.coverage().catch(() => undefined);
      // The newest blocks may still be replaced: they always come from the chain.
      const settled = latest - LOG_SETTLE_BLOCKS;
      const coveredTo =
        coverage === undefined
          ? undefined
          : coverage.toBlock < settled
            ? coverage.toBlock
            : settled;
      const indexed = async (range: BlockRange, eventName: 'Traveled' | 'Towed') => {
        if (index === undefined) throw new Error('No index.');
        const logs = await index.read(range, { eventNames: [eventName], player: wallet });
        return indexedGameLogs(instance.chainId, logs);
      };
      const chainTraveled = async (range: BlockRange) => {
        const logs = await readLogPages({
          range,
          governor,
          read: (page) =>
            client.publicClient.getContractEvents({
              ...client.contract,
              eventName: 'Traveled',
              args: { player: wallet },
              ...page,
              strict: true,
            }),
        });
        return logs;
      };
      const chainTowed = async (range: BlockRange) => {
        const logs = await readLogPages({
          range,
          governor,
          read: (page) =>
            client.publicClient.getContractEvents({
              ...client.contract,
              eventName: 'Towed',
              args: { player: wallet },
              ...page,
              strict: true,
            }),
        });
        return logs;
      };
      const reader: TripEventReader = {
        traveled: async (range: BlockRange) => {
          const logs = await readStitched(
            range,
            coveredTo,
            async (part) => eventsOf(await indexed(part, 'Traveled'), 'Traveled', undefined, 0n),
            chainTraveled,
          );
          return logs.map((log) => ({
            blockNumber: log.blockNumber,
            logIndex: log.logIndex,
            from: log.args.from,
            to: log.args.to,
            arrivalTime: log.args.arrivalTime,
          }));
        },
        towed: async (range: BlockRange) => {
          const logs = await readStitched(
            range,
            coveredTo,
            async (part) => eventsOf(await indexed(part, 'Towed'), 'Towed', undefined, 0n),
            chainTowed,
          );
          return logs.map((log) => ({ blockNumber: log.blockNumber, logIndex: log.logIndex }));
        },
      };
      const ranges = searchRanges(
        latest,
        BigInt(instance.deployBlock),
        recentTripBlocks(MIN_BLOCK_SECONDS[network.name]),
        LOG_PAGE_BLOCKS[network.name].max,
      );
      const start = await findTripStart(reader, target, ranges);
      // Thrown, so that the query tries again: a fresh trip's events may not be indexed yet.
      if (start === undefined) throw new Error('The start of the trip is not on chain yet.');
      return start;
    },
    enabled: target !== undefined,
    staleTime: Infinity,
    retry: TRIP_START_RETRIES,
  });
  return query.data;
}
