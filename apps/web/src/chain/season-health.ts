import type { NetworkName } from '@deeppull/fhe-client';

/**
 * Whether the open season can be played: the node answers, and the game contract is at the
 * address the client was built with. A season that is not ready is checked again by itself,
 * first after a short pause, then less often, while a screen shows the problem.
 */
export type SeasonHealth =
  /** The node answers and the game contract is there. */
  | 'ready'
  /** The node does not answer: it is not running, or the network is down. */
  | 'unreachable'
  /** The node answers, but there is no contract at the season address (not deployed yet). */
  | 'not-deployed';

/** The result of the latest check, with the number of checks in a row that found a problem. */
export interface SeasonCheck {
  readonly health: SeasonHealth;
  readonly failedChecks: number;
}

/** What a check needs from the chain: the code at an address (viem's `getCode`). */
export interface ContractCodeReader {
  getCode(parameters: { address: `0x${string}` }): Promise<`0x${string}` | undefined>;
}

/** The pause before the first check again, in milliseconds. */
export const SEASON_RETRY_FIRST_MS = 2_000;

/** The longest pause between two checks, in milliseconds. */
export const SEASON_RETRY_MAX_MS = 10_000;

/**
 * Checks the season once. It never throws: a node that does not answer is `unreachable`.
 *
 * @param reader The public client of the season's network.
 * @param game The address of the season instance.
 */
export async function probeSeason(
  reader: ContractCodeReader,
  game: `0x${string}`,
): Promise<SeasonHealth> {
  let code: `0x${string}` | undefined;
  try {
    code = await reader.getCode({ address: game });
  } catch {
    return 'unreachable';
  }
  return code === undefined || code === '0x' ? 'not-deployed' : 'ready';
}

/** The check that follows `previous` when a probe found `health`. */
export function nextSeasonCheck(
  previous: SeasonCheck | undefined,
  health: SeasonHealth,
): SeasonCheck {
  return {
    health,
    failedChecks: health === 'ready' ? 0 : (previous?.failedChecks ?? 0) + 1,
  };
}

/**
 * The pause before the next check: 2 s after the first failed check, then twice as long each
 * time, at most 10 s.
 *
 * @param failedChecks The failed checks in a row so far (1 after the first).
 */
export function seasonRetryDelay(failedChecks: number): number {
  const count = Math.max(1, Math.floor(failedChecks));
  return Math.min(SEASON_RETRY_FIRST_MS * 2 ** (count - 1), SEASON_RETRY_MAX_MS);
}

/**
 * When to check the season again, or false to stop. A season that is not ready is checked again
 * with the backoff of `seasonRetryDelay`. A ready season is checked again every
 * `SEASON_RETRY_MAX_MS` only while `watching` (a screen shows that the season could not be read).
 */
export function seasonCheckInterval(
  check: SeasonCheck | undefined,
  watching: boolean,
): number | false {
  if (check === undefined) return false;
  if (check.health === 'ready') return watching ? SEASON_RETRY_MAX_MS : false;
  return seasonRetryDelay(check.failedChecks);
}

/**
 * The sentence a player reads about a season that cannot be played. On the local node it says
 * what to do in the terminal.
 *
 * @param health The latest check, undefined while the first one runs.
 * @param network The network of the season.
 */
export function seasonProblemText(health: SeasonHealth | undefined, network: NetworkName): string {
  const local = network === 'localhost';
  switch (health) {
    case 'unreachable':
      return local
        ? 'The local chain is not running. Start it with pnpm dev:local.'
        : 'The season could not be reached. Check your connection.';
    case 'not-deployed':
      return local
        ? 'The local season is not deployed yet. Wait for pnpm dev:local to finish.'
        : 'The season was not found on this network.';
    case 'ready':
      return 'The season could not be read. Trying again.';
    case undefined:
      return 'The season could not be reached. Checking again.';
  }
}
