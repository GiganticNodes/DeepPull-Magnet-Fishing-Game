import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';

import { PLAYER_REFRESH_MS } from '../app/config.ts';
import { useGame } from '../app/GameContext.tsx';
import { chainNow, syncClock, type ChainClock } from '../lib/time.ts';

const CLOCK_TICK_MS = 1_000;

/** The first element of the query key of the chain clock, for a refresh after a transaction. */
export const CHAIN_CLOCK_QUERY_KEY = 'chain-clock';

function wallClockSeconds(): number {
  return Math.floor(Date.now() / 1_000);
}

/** The clock of the browser in seconds, refreshed every second. */
export function useLocalSeconds(): number {
  const [now, setNow] = useState(wallClockSeconds);
  useEffect(() => {
    const timer = setInterval(() => {
      setNow(wallClockSeconds());
    }, CLOCK_TICK_MS);
    return () => {
      clearInterval(timer);
    };
  }, []);
  return now;
}

/**
 * The current time of the chain in seconds, as well as the client can tell, refreshed every
 * second. Arrival times, cast intervals, and the session expiry are measured against it.
 */
export function useChainNow(): number {
  const { client, instance } = useGame();
  const queryClient = useQueryClient();
  const local = useLocalSeconds();
  const queryKey = [CHAIN_CLOCK_QUERY_KEY, instance.chainId];
  const clock = useQuery({
    queryKey,
    queryFn: async () => {
      const reading = await client.clock();
      return syncClock(queryClient.getQueryData<ChainClock>(queryKey), reading, wallClockSeconds());
    },
    refetchInterval: PLAYER_REFRESH_MS,
  });
  return chainNow(clock.data, local);
}
