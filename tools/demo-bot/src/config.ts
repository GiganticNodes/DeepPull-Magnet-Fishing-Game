import { isNetworkName, type NetworkName } from '@deeppull/fhe-client/node';
import type { Hex } from 'viem';

import { TARGET_STAGES, isTargetStage, type TargetStage } from './targets.ts';

/**
 * The settings of a bot run, read from the environment (the root `.env` of the repository,
 * loaded by `src/cli.ts`; a variable set in the shell wins) and the command line. Error messages
 * name the setting that is wrong and never repeat its value: a value can be a private key or an
 * RPC address with a key in it.
 */

/**
 * The settings the bot reads from the root `.env`. Nothing else of the file (the ElevenLabs key of
 * the asset pipeline) is loaded into the bot.
 */
export const BOT_ENV_NAMES = [
  'BOT_NETWORK',
  'SEPOLIA_RPC_URL',
  'LOCAL_RPC_URL',
  'BOT_SEASON',
  'BOT_PRIVATE_KEYS',
  'BOT_TARGETS',
  'BOT_FAST_FORWARD',
] as const;

/** The address of the local node when `LOCAL_RPC_URL` is not set, as in the contracts package. */
export const DEFAULT_LOCAL_RPC_URL = 'http://127.0.0.1:8545';

/** One wallet the bot plays, and how far. */
export interface WalletPlan {
  /** The private key of the wallet. Held in memory only, never logged. */
  readonly key: Hex;
  readonly target: TargetStage;
}

export interface BotConfig {
  readonly network: NetworkName;
  /** The RPC endpoint. Undefined: the public endpoint of the Zama SDK preset. */
  readonly rpcUrl: string | undefined;
  /** The season instance: `live`, `showcase`, or a development name such as `dev`. */
  readonly season: string;
  readonly wallets: readonly WalletPlan[];
  /** Skip waits by advancing the clock of the local node. Local rehearsals only. */
  readonly fastForward: boolean;
  /** Print the public state of every wallet and exit without playing. */
  readonly statusOnly: boolean;
}

/** A setting is missing or wrong. The message is safe to print. */
export class ConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ConfigError';
  }
}

const PRIVATE_KEY = /^0x[0-9a-fA-F]{64}$/;

type Environment = Readonly<Record<string, string | undefined>>;

function setting(environment: Environment, name: string): string | undefined {
  const value = environment[name]?.trim();
  return value === undefined || value === '' ? undefined : value;
}

function list(value: string | undefined): string[] {
  return (value ?? '')
    .split(',')
    .map((entry) => entry.trim())
    .filter((entry) => entry !== '');
}

function parseKeys(environment: Environment): Hex[] {
  const entries = list(setting(environment, 'BOT_PRIVATE_KEYS'));
  if (entries.length === 0) {
    throw new ConfigError('Set BOT_PRIVATE_KEYS to the private keys of the wallets to play.');
  }
  const keys: Hex[] = [];
  for (const [index, entry] of entries.entries()) {
    if (!PRIVATE_KEY.test(entry)) {
      throw new ConfigError(
        `BOT_PRIVATE_KEYS entry ${index + 1} is not a 0x prefixed 32 byte hex key.`,
      );
    }
    const key = entry.toLowerCase() as Hex;
    const earlier = keys.indexOf(key);
    if (earlier !== -1) {
      throw new ConfigError(
        `BOT_PRIVATE_KEYS entries ${earlier + 1} and ${index + 1} are the same key.`,
      );
    }
    keys.push(key);
  }
  return keys;
}

function parseTargets(environment: Environment, count: number): TargetStage[] {
  const entries = list(setting(environment, 'BOT_TARGETS'));
  const stages = TARGET_STAGES.join(', ');
  if (entries.length === 0) {
    throw new ConfigError(`Set BOT_TARGETS to one of ${stages} per wallet.`);
  }
  const targets: TargetStage[] = [];
  for (const [index, entry] of entries.entries()) {
    if (!isTargetStage(entry)) {
      throw new ConfigError(`BOT_TARGETS entry ${index + 1} is not one of ${stages}.`);
    }
    targets.push(entry);
  }
  if (targets.length === 1) return Array.from({ length: count }, () => targets[0] ?? 'rope');
  if (targets.length !== count) {
    throw new ConfigError(
      `BOT_TARGETS names ${targets.length} stages for ${count} wallets: give one per wallet, or one for all.`,
    );
  }
  return targets;
}

function parseFlag(environment: Environment, name: string): boolean {
  const value = setting(environment, name);
  if (value === undefined || value === '0' || value === 'false') return false;
  if (value === '1' || value === 'true') return true;
  throw new ConfigError(`${name} must be 1 or 0.`);
}

/**
 * Reads the settings of a run.
 *
 * @param environment The process environment.
 * @param args The command line arguments after the script: `--status`, `--fast-forward`.
 * @throws ConfigError when a setting is missing or wrong.
 */
export function parseConfig(environment: Environment, args: readonly string[]): BotConfig {
  for (const arg of args) {
    if (arg !== '--status' && arg !== '--fast-forward') {
      throw new ConfigError(`Unknown option ${arg}. Options: --status, --fast-forward.`);
    }
  }
  const networkName = setting(environment, 'BOT_NETWORK') ?? 'sepolia';
  if (!isNetworkName(networkName)) {
    throw new ConfigError('BOT_NETWORK must be sepolia or localhost.');
  }
  const fastForward = args.includes('--fast-forward') || parseFlag(environment, 'BOT_FAST_FORWARD');
  if (fastForward && networkName !== 'localhost') {
    throw new ConfigError(
      'Fast forward advances the clock of a local node. It is refused on any other network.',
    );
  }
  const rpcUrl =
    networkName === 'localhost'
      ? (setting(environment, 'LOCAL_RPC_URL') ?? DEFAULT_LOCAL_RPC_URL)
      : setting(environment, 'SEPOLIA_RPC_URL');
  if (rpcUrl !== undefined && !URL.canParse(rpcUrl)) {
    throw new ConfigError(
      `${networkName === 'localhost' ? 'LOCAL_RPC_URL' : 'SEPOLIA_RPC_URL'} is not a URL.`,
    );
  }
  const keys = parseKeys(environment);
  const targets = parseTargets(environment, keys.length);
  return {
    network: networkName,
    rpcUrl,
    season: setting(environment, 'BOT_SEASON') ?? 'live',
    wallets: keys.map((key, index) => ({ key, target: targets[index] ?? 'rope' })),
    fastForward,
    statusOnly: args.includes('--status'),
  };
}
