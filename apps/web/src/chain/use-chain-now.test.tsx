import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, renderHook } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { ChainClock } from '../lib/time.ts';
import {
  CHAIN_CLOCK_QUERY_KEY,
  msToNextSecond,
  useChainNowReader,
  useLocalSeconds,
} from './use-chain-now.ts';

vi.mock('../app/GameContext.tsx', () => ({ useGame: () => ({ instance: { chainId: 31337 } }) }));

/**
 * Bug 164: the fishing HUD and the throw check each ticked a one second timer of their own, up to
 * a second apart, so the HUD formatted a wait the check still held ("throw again in 0 s"), and a
 * throw let go as the line settled could be refused by a tick a second old.
 */

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date(1_000_000_000_250));
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('the second the screen reads', () => {
  it('waits until the next whole second of the wall clock', () => {
    expect(msToNextSecond(1_000_250)).toBe(750);
    expect(msToNextSecond(1_000_999)).toBe(1);
    expect(msToNextSecond(1_000_000)).toBe(1_000);
    expect(msToNextSecond(-250)).toBe(250);
  });

  it('ticks every reader at the start of each second, however far apart they mounted', () => {
    const first = renderHook(() => useLocalSeconds());
    act(() => {
      vi.advanceTimersByTime(430);
    });
    const second = renderHook(() => useLocalSeconds());
    expect(first.result.current).toBe(1_000_000_000);
    expect(second.result.current).toBe(1_000_000_000);
    for (let step = 1; step <= 5; step += 1) {
      // Just before the next second both still read the old one, just after both the new one.
      act(() => {
        vi.advanceTimersByTime((1_000_000_000 + step) * 1_000 - 2 - Date.now());
      });
      expect(first.result.current).toBe(1_000_000_000 + step - 1);
      expect(second.result.current).toBe(1_000_000_000 + step - 1);
      act(() => {
        vi.advanceTimersByTime(2);
      });
      expect(first.result.current).toBe(1_000_000_000 + step);
      expect(second.result.current).toBe(1_000_000_000 + step);
    }
  });
});

describe('the chain time read as the player acts', () => {
  function wrapper(client: QueryClient) {
    return function Providers({ children }: { readonly children: ReactNode }) {
      return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
    };
  }

  it('is the browser clock before the first reading, then the chain estimate of this instant', () => {
    const client = new QueryClient();
    const { result } = renderHook(() => useChainNowReader(), { wrapper: wrapper(client) });
    expect(result.current()).toBe(1_000_000_000);
    const clock: ChainClock = { offset: 7, latest: 1_000_000_003 };
    client.setQueryData([CHAIN_CLOCK_QUERY_KEY, 31337], clock);
    expect(result.current()).toBe(1_000_000_007);
    // No render in between: the reader follows the wall clock on its own.
    vi.setSystemTime(new Date(1_000_000_002_100));
    expect(result.current()).toBe(1_000_000_009);
    // The chain is never earlier than its latest block.
    client.setQueryData([CHAIN_CLOCK_QUERY_KEY, 31337], { offset: -60, latest: 1_000_000_020 });
    expect(result.current()).toBe(1_000_000_020);
  });
});
