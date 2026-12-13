import { useQuery } from '@tanstack/react-query';

import { LOG_PAGE_BLOCKS, MIN_BLOCK_SECONDS } from '../app/config.ts';
import { useGame } from '../app/GameContext.tsx';
import type { TripStart } from '../systems/world-sync.ts';
import { logGovernor } from './event-log.ts';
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
 * only while `target` is set: the world asks only when it did not see the trip start.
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
      const reader: TripEventReader = {
        traveled: async (range: BlockRange) => {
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
          return logs.map((log) => ({
            blockNumber: log.blockNumber,
            logIndex: log.logIndex,
            from: log.args.from,
            to: log.args.to,
            arrivalTime: log.args.arrivalTime,
          }));
        },
        towed: async (range: BlockRange) => {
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
          return logs.map((log) => ({ blockNumber: log.blockNumber, logIndex: log.logIndex }));
        },
      };
      const latest = await client.publicClient.getBlockNumber();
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
