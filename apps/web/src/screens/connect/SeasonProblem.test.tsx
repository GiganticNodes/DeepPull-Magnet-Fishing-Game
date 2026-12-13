import { gameNetwork, type SeasonInstance } from '@deeppull/fhe-client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { GameContext, type Game } from '../../app/GameContext.tsx';
import { createGameClient } from '../../chain/game-client.ts';
import { memorySessionKeyStore } from '../../chain/session-account.ts';
import { SeasonProblem, type SeasonProblemProps } from './SeasonProblem.tsx';

/**
 * The season check of the connect screen and of a wallet whose angler could not be read
 * (bug 136): it says what is wrong on the local node, checks again by itself with a backoff, and
 * lets the page go on once the chain is ready, without a reload.
 */

const INSTANCE: SeasonInstance = {
  season: 'dev',
  network: 'localhost',
  chainId: 31337,
  game: '0x8A791620dd6260079BF849Dc5567aDC3F2FdC318',
  seasonStart: 0,
  seasonEnd: 1,
  playerCap: 32,
  deployBlock: 0,
};

type Chain = 'down' | 'empty' | 'ready';

/** Renders the notice against a local node whose state the test changes. */
function renderProblem(props: SeasonProblemProps, start: Chain = 'down') {
  const chain: { state: Chain } = { state: start };
  const network = gameNetwork('localhost');
  const client = createGameClient(INSTANCE, network);
  const getCode = vi.spyOn(client.publicClient, 'getCode').mockImplementation(() => {
    if (chain.state === 'down') return Promise.reject(new TypeError('Failed to fetch'));
    return Promise.resolve(chain.state === 'empty' ? undefined : '0x6080');
  });
  const game: Game = {
    instance: INSTANCE,
    network,
    client,
    sessionStore: memorySessionKeyStore(),
  };
  render(
    <QueryClientProvider client={new QueryClient()}>
      <GameContext value={game}>
        <SeasonProblem {...props} />
      </GameContext>
    </QueryClientProvider>,
  );
  return { chain, getCode };
}

/**
 * Lets the fake clock run `ms`, then 10 ms more for the checks it started to settle (TanStack
 * Query tells the screen about a result on a timer of its own).
 */
async function elapse(ms: number) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
  for (let round = 0; round < 10; round += 1) {
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1);
    });
  }
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('the season check', () => {
  it('names the problem on the local node and recovers by itself once the chain is ready', async () => {
    const onRetry = vi.fn();
    const { chain, getCode } = renderProblem({ onRetry });
    await elapse(0);
    expect(
      screen.getByText('The local chain is not running. Start it with pnpm dev:local.'),
    ).toBeTruthy();
    expect(getCode).toHaveBeenCalledTimes(1);

    // The node starts, the deploy is still running: the next check comes 2 s after the first.
    chain.state = 'empty';
    await elapse(1_900);
    expect(getCode).toHaveBeenCalledTimes(1);
    await elapse(100);
    expect(getCode).toHaveBeenCalledTimes(2);
    expect(
      screen.getByText('The local season is not deployed yet. Wait for pnpm dev:local to finish.'),
    ).toBeTruthy();

    // The deploy finishes: the next check, 4 s after the second, finds the game.
    chain.state = 'ready';
    await elapse(3_900);
    expect(getCode).toHaveBeenCalledTimes(2);
    await elapse(100);
    expect(getCode).toHaveBeenCalledTimes(3);
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.queryByText('Try again')).toBeNull();
    expect(onRetry).toHaveBeenCalledTimes(1);

    // A ready season is not polled on the connect screen.
    await elapse(60_000);
    expect(getCode).toHaveBeenCalledTimes(3);
  });

  it('backs off up to 10 s between checks while the chain stays down', async () => {
    const { getCode } = renderProblem({});
    await elapse(0);
    const gaps = [2_000, 4_000, 8_000, 10_000, 10_000];
    for (const [index, gap] of gaps.entries()) {
      await elapse(gap - 100);
      expect(getCode).toHaveBeenCalledTimes(index + 1);
      await elapse(80);
      expect(getCode).toHaveBeenCalledTimes(index + 2);
    }
  });

  it('checks again at once on "Try again", and starts the backoff over', async () => {
    const onRetry = vi.fn();
    const { getCode } = renderProblem({ onRetry });
    await elapse(0);
    await elapse(2_000);
    await elapse(4_000);
    await elapse(8_000);
    expect(getCode).toHaveBeenCalledTimes(4);

    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await elapse(0);
    expect(onRetry).toHaveBeenCalledTimes(1);
    expect(getCode).toHaveBeenCalledTimes(5);
    // The backoff starts over: 2 s, not 10 s.
    await elapse(2_000);
    expect(getCode).toHaveBeenCalledTimes(6);
  });

  it('stays where the angler could not be read, and reads it again when the season is ready', async () => {
    const onRetry = vi.fn();
    renderProblem({ always: true, onRetry }, 'ready');
    await elapse(0);
    expect(screen.getByText('The season could not be read. Trying again.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Try again' })).toBeTruthy();
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it('shows the way back to the title screen after "Try again" where the angler could not be read', async () => {
    renderProblem({ always: true, exit: <button type="button">Use another wallet</button> });
    await elapse(0);
    const buttons = screen.getAllByRole('button').map((button) => button.textContent);
    expect(buttons).toEqual(['Try again', 'Use another wallet']);
  });
});
