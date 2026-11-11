/**
 * The command line of the season operation wrappers (`tasks/season-ops.ts`), without side
 * effects so that it can be tested. The scripts themselves live in `tools/season-ops`
 * (docs/adr/0005-season-ops-workspace.md).
 */

/** Scripts of `@deeppull/season-ops` the wrappers run. */
export const SEASON_OPS_COMMANDS = ['reveal', 'smoke'] as const;

export type SeasonOpsCommand = (typeof SEASON_OPS_COMMANDS)[number];

/** Networks a season script works on. */
export type SeasonOpsNetwork = 'sepolia' | 'localhost';

/** Environment variables that carry the secrets to the script, and nothing else. */
export const RPC_URL_VARIABLE = 'SEPOLIA_RPC_URL';
export const PRIVATE_KEY_VARIABLE = 'SEASON_OPS_PRIVATE_KEY';

export interface SeasonOpsInvocation {
  readonly command: SeasonOpsCommand;
  readonly network: SeasonOpsNetwork;
  /** The arguments for the script, passed on unchanged. */
  readonly args: readonly string[];
}

/**
 * Season names, addresses, numbers, and flags. The arguments reach a shell, so anything else
 * is refused. Secrets never travel as arguments: they go through the environment.
 */
const SAFE_ARGUMENT = /^[A-Za-z0-9._:=-]+$/;

function isCommand(value: string | undefined): value is SeasonOpsCommand {
  return (SEASON_OPS_COMMANDS as readonly (string | undefined)[]).includes(value);
}

/** Options that decide where a script works: given at most once each. */
const SINGLE_OPTIONS = ['--network', '--season', '--game'] as const;

/** How often `--<name> <value>` or `--<name>=<value>` appears. */
function occurrences(args: readonly string[], option: string): number {
  return args.filter((arg) => arg === option || arg.startsWith(`${option}=`)).length;
}

/** The network named by `--network <name>` or `--network=<name>`. */
function networkOf(args: readonly string[]): string | undefined {
  for (const [index, arg] of args.entries()) {
    if (arg === '--network') return args[index + 1];
    if (arg.startsWith('--network=')) return arg.slice('--network='.length);
  }
  return undefined;
}

/**
 * Reads the command line of a wrapper: the script, then its arguments.
 *
 * @param argv The arguments after the wrapper script.
 */
export function parseSeasonOpsInvocation(argv: readonly string[]): SeasonOpsInvocation {
  const [command, ...args] = argv;
  if (!isCommand(command)) {
    throw new Error(`The first argument must be one of ${SEASON_OPS_COMMANDS.join(', ')}.`);
  }
  for (const [index, arg] of args.entries()) {
    if (!SAFE_ARGUMENT.test(arg)) {
      throw new Error(
        `Argument ${index + 1} holds characters a season script never takes. Pass secrets through the Hardhat keystore, never as arguments.`,
      );
    }
  }
  // The wrapper reads the first value and the script the last: a repeated option could open
  // the keystore for one network and run on another, so it is refused.
  for (const option of SINGLE_OPTIONS) {
    if (occurrences(args, option) > 1) {
      throw new Error(`Give ${option} only once. The scripts in package.json may set it already.`);
    }
  }
  const network = networkOf(args);
  if (network !== 'sepolia' && network !== 'localhost') {
    throw new Error('Name the network with --network sepolia or --network localhost.');
  }
  return { command, network, args };
}

/** The pnpm command that runs the script in its workspace. */
export function seasonOpsShellCommand(invocation: SeasonOpsInvocation): string {
  return [
    'pnpm',
    '--filter',
    '@deeppull/season-ops',
    'run',
    invocation.command,
    ...invocation.args,
  ].join(' ');
}
