import { describe, expect, it, vi } from 'vitest';

import {
  SEASON_RETRY_FIRST_MS,
  SEASON_RETRY_MAX_MS,
  nextSeasonCheck,
  probeSeason,
  seasonCheckInterval,
  seasonProblemText,
  seasonRetryDelay,
} from './season-health.ts';

const GAME = '0x8A791620dd6260079BF849Dc5567aDC3F2FdC318';

describe('a check of the season', () => {
  it('is unreachable when the node does not answer', async () => {
    const getCode = vi.fn(() => Promise.reject(new TypeError('Failed to fetch')));
    await expect(probeSeason({ getCode }, GAME)).resolves.toBe('unreachable');
    expect(getCode).toHaveBeenCalledWith({ address: GAME });
  });

  it('is not deployed when the node answers without a contract at the address', async () => {
    await expect(probeSeason({ getCode: () => Promise.resolve(undefined) }, GAME)).resolves.toBe(
      'not-deployed',
    );
    await expect(probeSeason({ getCode: () => Promise.resolve('0x') }, GAME)).resolves.toBe(
      'not-deployed',
    );
  });

  it('is ready when the game contract is there', async () => {
    await expect(probeSeason({ getCode: () => Promise.resolve('0x6080') }, GAME)).resolves.toBe(
      'ready',
    );
  });

  it('counts the failed checks in a row, and starts over once the season is ready', () => {
    const first = nextSeasonCheck(undefined, 'unreachable');
    const second = nextSeasonCheck(first, 'not-deployed');
    expect([first.failedChecks, second.failedChecks]).toEqual([1, 2]);
    expect(nextSeasonCheck(second, 'ready')).toEqual({ health: 'ready', failedChecks: 0 });
    expect(nextSeasonCheck(nextSeasonCheck(second, 'ready'), 'unreachable').failedChecks).toBe(1);
  });
});

describe('the retry of the season check', () => {
  it('waits 2 s after the first failed check, then twice as long, at most 10 s', () => {
    expect([1, 2, 3, 4, 5, 20].map(seasonRetryDelay)).toEqual([
      2_000, 4_000, 8_000, 10_000, 10_000, 10_000,
    ]);
    expect(seasonRetryDelay(0)).toBe(SEASON_RETRY_FIRST_MS);
  });

  it('goes on while the season is not ready', () => {
    expect(seasonCheckInterval({ health: 'unreachable', failedChecks: 1 }, false)).toBe(2_000);
    expect(seasonCheckInterval({ health: 'not-deployed', failedChecks: 3 }, false)).toBe(8_000);
  });

  it('stops once the season is ready, unless a screen still waits for the season', () => {
    expect(seasonCheckInterval({ health: 'ready', failedChecks: 0 }, false)).toBe(false);
    expect(seasonCheckInterval({ health: 'ready', failedChecks: 0 }, true)).toBe(
      SEASON_RETRY_MAX_MS,
    );
    expect(seasonCheckInterval(undefined, true)).toBe(false);
  });
});

describe('the message about a season that cannot be played', () => {
  it('tells what to run on the local node', () => {
    expect(seasonProblemText('unreachable', 'localhost')).toBe(
      'The local chain is not running. Start it with pnpm dev:local.',
    );
    expect(seasonProblemText('not-deployed', 'localhost')).toBe(
      'The local season is not deployed yet. Wait for pnpm dev:local to finish.',
    );
  });

  it('speaks of the connection on Sepolia', () => {
    expect(seasonProblemText('unreachable', 'sepolia')).toBe(
      'The season could not be reached. Check your connection.',
    );
    expect(seasonProblemText('not-deployed', 'sepolia')).toBe(
      'The season was not found on this network.',
    );
  });

  it('says that it tries again when the season is ready but could not be read', () => {
    expect(seasonProblemText('ready', 'localhost')).toBe(
      'The season could not be read. Trying again.',
    );
    expect(seasonProblemText(undefined, 'sepolia')).toBe(
      'The season could not be reached. Checking again.',
    );
  });

  it('never holds an em dash', () => {
    for (const health of ['ready', 'unreachable', 'not-deployed', undefined] as const) {
      for (const network of ['localhost', 'sepolia'] as const) {
        expect(seasonProblemText(health, network)).not.toContain('\u2014');
      }
    }
  });
});
