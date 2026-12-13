import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useState } from 'react';

import { PLAYER_REFRESH_MS } from '../app/config.ts';
import { useGame } from '../app/GameContext.tsx';
import { chainNow, syncClock, type ChainClock } from '../lib/time.ts';

const CLOCK_TICK_MS = 1_000;

/** The first element of the query key of the chain clock, for a refresh after a transaction. */
export const CHAIN_CLOCK_QUERY_KEY = 'chain-clock';

function wallClockSeconds(): number {
  return Math.floor(Date.now() / 1_000);
}

/**
 * Milliseconds from `nowMs` (wall clock) to the start of its next whole second, 1 to 1000. Every
 * user of `useLocalSeconds` ticks there, so two parts of the screen never read different seconds:
 * the fishing HUD and the throw check once ticked on timers of their own, up to a second apart,
 * and the HUD formatted a wait that the check still held as "0 s".
 */
export function msToNextSecond(nowMs: number): number {
  const into = ((nowMs % CLOCK_TICK_MS) + CLOCK_TICK_MS) % CLOCK_TICK_MS;
  return CLOCK_TICK_MS - into;
}

/** The clock of the browser in seconds, refreshed as each wall clock second begins. */
export function useLocalSeconds(): number {
  const [now, setNow] = useState(wallClockSeconds);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const tick = (): void => {
      setNow(wallClockSeconds());
      timer = setTimeout(tick, msToNextSecond(Date.now()));
    };
    timer = setTimeout(tick, msToNextSecond(Date.now()));
    return () => {
      clearTimeout(timer);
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

/**
 * The time a gas estimate sent now runs at, in seconds, refreshed with `useChainNow`. On a real
 * network the estimate runs on the latest block, whose timestamp can trail `useChainNow` by a
 * slot: a move that needs the chain past a moment (an arrival) is refused until a block past it
 * exists. A local node estimates on its pending block, which `useChainNow` reads exactly. Zero
 * before the first reading of a real network: a move that waits on it waits for that reading.
 */
export function useBlockTime(): number {
  const { instance, network } = useGame();
  const queryClient = useQueryClient();
  const now = useChainNow();
  if (!network.encrypted) return now;
  return (
    queryClient.getQueryData<ChainClock>([CHAIN_CLOCK_QUERY_KEY, instance.chainId])?.latest ?? 0
  );
}

/**
 * Reads the chain time at the moment it is called: the estimate of `useChainNow`, from the same
 * clock reading, without waiting for its next tick. For a check that must agree with the chain at
 * the instant the player acts (a throw let go just as the line settles) and for a line that must
 * go the moment that check passes. Needs a component that uses `useChainNow` to keep the reading
 * fresh; before the first reading it is the browser clock, as `useChainNow` is.
 */
export function useChainNowReader(): () => number {
  const { instance } = useGame();
  const queryClient = useQueryClient();
  const chainId = instance.chainId;
  return useCallback(
    () =>
      chainNow(
        queryClient.getQueryData<ChainClock>([CHAIN_CLOCK_QUERY_KEY, chainId]),
        wallClockSeconds(),
      ),
    [queryClient, chainId],
  );
}
