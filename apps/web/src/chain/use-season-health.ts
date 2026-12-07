import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback } from 'react';

import { useGame } from '../app/GameContext.tsx';
import {
  nextSeasonCheck,
  probeSeason,
  seasonCheckInterval,
  type SeasonCheck,
} from './season-health.ts';

/** The query key of the season check of a season instance. */
export function seasonHealthQueryKey(chainId: number, game: string) {
  return ['season-health', chainId, game] as const;
}

/**
 * Whether the open season can be played (`season-health.ts`). The check runs when a screen
 * mounts, and again by itself with a backoff while it finds a problem.
 *
 * @param watching True on a screen that shows that the season could not be read: the check also
 * goes on, slowly, while the season looks ready.
 */
export function useSeasonHealth(watching: boolean) {
  const { client, instance } = useGame();
  const queryClient = useQueryClient();
  const queryKey = seasonHealthQueryKey(instance.chainId, instance.game);
  const query = useQuery({
    queryKey,
    queryFn: async (): Promise<SeasonCheck> => {
      const health = await probeSeason(client.publicClient, instance.game);
      return nextSeasonCheck(queryClient.getQueryData<SeasonCheck>(queryKey), health);
    },
    // A probe never throws: its result is the problem, and the interval below is its retry.
    retry: false,
    refetchInterval: (current) => seasonCheckInterval(current.state.data, watching),
    refetchOnWindowFocus: true,
  });

  /** Checks again now, and starts the backoff over. */
  const { chainId, game } = instance;
  const checkAgain = useCallback(async () => {
    const key = seasonHealthQueryKey(chainId, game);
    queryClient.setQueryData<SeasonCheck>(key, (old) =>
      old === undefined ? old : { ...old, failedChecks: 0 },
    );
    await queryClient.refetchQueries({ queryKey: key, exact: true });
  }, [queryClient, chainId, game]);

  return { check: query.data, checking: query.isFetching, checkAgain };
}
