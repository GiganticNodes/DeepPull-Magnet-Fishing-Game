import { spawn } from 'node:child_process';
import path from 'node:path';

// `hardhat/config` only defines helpers; the runtime environment is loaded for Sepolia only.
import { configVariable } from 'hardhat/config';
import type { HookManager } from 'hardhat/types/hooks';

import { localRpcUrl } from './local-rpc.ts';
import {
  PRIVATE_KEY_VARIABLE,
  RPC_URL_VARIABLE,
  parseSeasonOpsInvocation,
  seasonOpsShellCommand,
  type SeasonOpsInvocation,
} from './season-ops-command.ts';

/**
 * Runs a script of `@deeppull/season-ops` with the secrets of the Hardhat keystore. These are
 * the script names of CLAUDE.md section 4:
 *
 *   pnpm --filter @deeppull/contracts reveal:showcase
 *   pnpm --filter @deeppull/contracts reveal:live
 *   pnpm --filter @deeppull/contracts test:sepolia --game <address of a smoke season>
 *
 * and their rehearsals on the local node, which need no secret:
 *
 *   pnpm --filter @deeppull/contracts reveal:local --season dev
 *   pnpm --filter @deeppull/contracts smoke:local --season dev --fast-clock
 *
 * The scripts decrypt through `@deeppull/fhe-client/node`, which this package cannot import:
 * the client package builds its bindings from this one (docs/adr/0005-season-ops-workspace.md).
 * So this wrapper resolves the configuration variables the way Hardhat does, an environment
 * variable first and then the keystore, which asks for its password, and hands them to the
 * script through its environment only: never as arguments, never in a file, never printed.
 *
 * `SEPOLIA_RPC_URL` comes from the `sepolia` network of `hardhat.config.ts`.
 * `SEASON_OPS_PRIVATE_KEY` is the wallet that pays for the reveal and plays the smoke test. It
 * is a separate wallet: the deployer key is used for deployment and pause only (CLAUDE.md 14).
 */

const packageDirectory = path.resolve(import.meta.dirname, '..');

/**
 * Resolves a configuration variable that is not part of the network configuration, through the
 * `configurationVariables.fetchValue` hook chain of Hardhat 3 (`hardhat/types/hooks`), which the
 * keystore plugin of `@nomicfoundation/hardhat-toolbox-viem` handles.
 */
async function resolveVariable(hooks: HookManager, name: string): Promise<string> {
  // Like Hardhat itself: an environment variable comes before the keystore.
  const fromEnvironment = process.env[name];
  if (fromEnvironment !== undefined && fromEnvironment.trim() !== '') return fromEnvironment;
  return hooks.runHandlerChain(
    'configurationVariables',
    'fetchValue',
    [configVariable(name)],
    (_context, variable) =>
      Promise.reject(
        new Error(
          `${variable.name} is not set. Store it once with: pnpm --filter @deeppull/contracts exec hardhat keystore set ${variable.name}`,
        ),
      ),
  );
}

/** The secrets of a Sepolia run, resolved from the Hardhat configuration. */
async function sepoliaSecrets(): Promise<NodeJS.ProcessEnv> {
  const { default: hre } = await import('hardhat');
  const sepolia = hre.config.networks.sepolia;
  if (sepolia?.type !== 'http') {
    throw new Error('hardhat.config.ts has no http network named sepolia.');
  }
  const rpcUrl = await sepolia.url.getUrl();
  const privateKey = await resolveVariable(hre.hooks, PRIVATE_KEY_VARIABLE);
  return { [RPC_URL_VARIABLE]: rpcUrl, [PRIVATE_KEY_VARIABLE]: privateKey };
}

async function environmentFor(invocation: SeasonOpsInvocation): Promise<NodeJS.ProcessEnv> {
  if (invocation.network === 'localhost') {
    return { ...process.env, LOCAL_RPC_URL: localRpcUrl() };
  }
  return { ...process.env, ...(await sepoliaSecrets()) };
}

async function main(): Promise<number> {
  const invocation = parseSeasonOpsInvocation(process.argv.slice(2));
  const env = await environmentFor(invocation);
  // The command holds checked arguments only; the shell finds pnpm on Windows and on POSIX.
  const child = spawn(seasonOpsShellCommand(invocation), {
    cwd: packageDirectory,
    shell: true,
    stdio: 'inherit',
    env,
  });
  return new Promise((resolve, reject) => {
    child.once('error', reject);
    child.once('exit', (code) => {
      resolve(code ?? 1);
    });
  });
}

try {
  process.exitCode = await main();
} catch (error) {
  // Messages of this wrapper and of Hardhat name variables, never their values.
  console.error(error instanceof Error ? error.message : 'The season script could not start.');
  process.exitCode = 1;
}
