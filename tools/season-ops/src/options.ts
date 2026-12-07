import { parseArgs } from 'node:util';

import { isNetworkName, type NetworkName } from '@deeppull/fhe-client/node';
import { getAddress, isAddress, type Address } from 'viem';

/**
 * Command line options of the season scripts. Secrets never come in through arguments: they
 * arrive in the environment (see `accounts.ts`).
 */

/** A mistake in the command line. The script prints the message and the usage, nothing else. */
export class UsageError extends Error {
  override readonly name = 'UsageError';
}

/** The season instance a script works on: a recorded season, or any deployed game. */
export type SeasonTarget =
  | { readonly kind: 'season'; readonly season: string }
  | { readonly kind: 'game'; readonly game: Address };

export interface CommonOptions {
  readonly network: NetworkName;
  readonly target: SeasonTarget;
  /** On the local node: the Hardhat test account that signs. */
  readonly localAccount: number;
}

export interface RevealOptions extends CommonOptions {
  /** Stop after sending this many transactions; run again to go on. Undefined: no limit. */
  readonly maxSteps: number | undefined;
}

/** The stages of the smoke test, in order. A run stops after the stage `--until` names. */
export const SMOKE_STAGES = ['register', 'cast', 'sell', 'buy'] as const;

export type SmokeStage = (typeof SMOKE_STAGES)[number];

export interface SmokeOptions extends CommonOptions {
  /** Casts at most; the test stops casting earlier once every result has appeared. */
  readonly casts: number;
  readonly until: SmokeStage;
  /** On the local node: move the clock forward instead of waiting for travel and intervals. */
  readonly fastClock: boolean;
}

/** Hardhat test accounts of the local node that the scripts sign with when none is named. */
export const DEFAULT_LOCAL_ACCOUNT = { reveal: 9, smoke: 2 } as const;

/**
 * Casts of a smoke test when `--casts` is not given: the 15 casts of beginner luck (ADR 0017),
 * which are never Empty, stuck, or a hazard, then 30 casts on the cells.
 */
export const DEFAULT_SMOKE_CASTS = 45;

/** A lake has 144 cells; the smoke test casts at the 80 cells of the shore zone. */
export const MAX_SMOKE_CASTS = 80;

const SEASON_NAME = /^[a-z][a-z0-9-]{0,31}$/;

const COMMON = {
  network: { type: 'string' },
  season: { type: 'string' },
  game: { type: 'string' },
  'local-account': { type: 'string' },
} as const;

export const REVEAL_USAGE = [
  'Usage: reveal --network <sepolia|localhost> (--season <name> | --game <address>) [--max-steps <n>]',
  '  [--local-account <n>]',
].join('\n');

export const SMOKE_USAGE = [
  'Usage: smoke --network <sepolia|localhost> (--season <name> | --game <address>)',
  `  [--casts <1 to ${MAX_SMOKE_CASTS}>] [--until <${SMOKE_STAGES.join('|')}>] [--fast-clock] [--local-account <n>]`,
].join('\n');

function wholeNumber(name: string, raw: string, least: number, most: number): number {
  const value = /^\d+$/.test(raw) ? Number(raw) : Number.NaN;
  if (!Number.isSafeInteger(value) || value < least || value > most) {
    throw new UsageError(`--${name} must be a whole number from ${least} to ${most}.`);
  }
  return value;
}

interface CommonValues {
  readonly network?: string | undefined;
  readonly season?: string | undefined;
  readonly game?: string | undefined;
  readonly 'local-account'?: string | undefined;
}

function common(values: CommonValues, defaultLocalAccount: number): CommonOptions {
  const network = values.network;
  if (network === undefined || !isNetworkName(network)) {
    throw new UsageError('--network must be sepolia or localhost.');
  }

  let target: SeasonTarget;
  if (values.season !== undefined && values.game !== undefined) {
    throw new UsageError('Name the season with --season or with --game, not both.');
  } else if (values.season !== undefined) {
    if (!SEASON_NAME.test(values.season)) {
      throw new UsageError('--season must be a season name such as live or showcase.');
    }
    target = { kind: 'season', season: values.season };
  } else if (values.game !== undefined) {
    if (!isAddress(values.game, { strict: false })) {
      throw new UsageError('--game must be the address of a deployed game.');
    }
    target = { kind: 'game', game: getAddress(values.game) };
  } else {
    throw new UsageError('Name the season with --season <name> or its address with --game.');
  }

  const rawAccount = values['local-account'];
  if (rawAccount !== undefined && network !== 'localhost') {
    throw new UsageError('--local-account picks a test account of the local node only.');
  }
  const localAccount =
    rawAccount === undefined
      ? defaultLocalAccount
      : wholeNumber('local-account', rawAccount, 0, 19);
  return { network, target, localAccount };
}

/** Runs the parser of `node:util` and reports its complaints as usage errors. */
function asUsage<T>(run: () => T): T {
  try {
    return run();
  } catch (error) {
    throw new UsageError(error instanceof Error ? error.message : 'The arguments are not valid.');
  }
}

export function parseRevealOptions(argv: readonly string[]): RevealOptions {
  const { values } = asUsage(() =>
    parseArgs({
      args: [...argv],
      options: { ...COMMON, 'max-steps': { type: 'string' } },
      strict: true,
      allowPositionals: false,
    }),
  );
  const rawSteps = values['max-steps'];
  return {
    ...common(values, DEFAULT_LOCAL_ACCOUNT.reveal),
    maxSteps:
      rawSteps === undefined
        ? undefined
        : wholeNumber('max-steps', rawSteps, 1, Number.MAX_SAFE_INTEGER),
  };
}

function isSmokeStage(value: string): value is SmokeStage {
  return (SMOKE_STAGES as readonly string[]).includes(value);
}

export function parseSmokeOptions(argv: readonly string[]): SmokeOptions {
  const { values } = asUsage(() =>
    parseArgs({
      args: [...argv],
      options: {
        ...COMMON,
        casts: { type: 'string' },
        until: { type: 'string' },
        'fast-clock': { type: 'boolean' },
      },
      strict: true,
      allowPositionals: false,
    }),
  );
  const options = common(values, DEFAULT_LOCAL_ACCOUNT.smoke);
  const until = values.until ?? 'buy';
  if (!isSmokeStage(until)) {
    throw new UsageError(`--until must be one of ${SMOKE_STAGES.join(', ')}.`);
  }
  const fastClock = values['fast-clock'] ?? false;
  if (fastClock && options.network !== 'localhost') {
    throw new UsageError('--fast-clock moves the clock of the local node only.');
  }
  return {
    ...options,
    casts:
      values.casts === undefined
        ? DEFAULT_SMOKE_CASTS
        : wholeNumber('casts', values.casts, 1, MAX_SMOKE_CASTS),
    until,
    fastClock,
  };
}
