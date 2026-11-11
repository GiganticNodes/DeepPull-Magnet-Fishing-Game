import { spawn, type ChildProcess } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';

import { localRpcPort, localRpcUrl } from './local-rpc.ts';

/**
 * One command for a local development season:
 *
 *   pnpm dev:local              (from the repository root)
 *   pnpm dev:local --verbose    (also prints every request the node serves)
 *   pnpm dev:local --controls   (deploys the test harness, for `local:grant`)
 *
 * It starts a Hardhat node with the cleartext FHEVM stack, deploys a season to it, records the
 * deployment in deployments/localhost/dev.json, rebuilds @deeppull/fhe-client so that the
 * client finds the season, and keeps the node running until Ctrl+C. Nothing is encrypted on
 * this node: it is a development and test target only.
 */

const RPC_URL = localRpcUrl();
const RPC_PORT = localRpcPort();
const READY_TIMEOUT_MS = 60_000;
const POLL_MS = 500;

const packageDirectory = path.resolve(import.meta.dirname, '..');
const verbose = process.argv.includes('--verbose');
const controls = process.argv.includes('--controls');

/** The command line entry of Hardhat, read from its own manifest. */
async function hardhatCli(): Promise<string> {
  const require = createRequire(import.meta.url);
  const manifestPath = require.resolve('hardhat/package.json');
  const manifest = JSON.parse(await readFile(manifestPath, 'utf8')) as {
    bin?: { hardhat?: string };
  };
  const entry = manifest.bin?.hardhat;
  if (entry === undefined) throw new Error('The Hardhat manifest names no command line entry.');
  return path.join(path.dirname(manifestPath), entry);
}

/** True when a JSON-RPC node answers at the local address. */
async function nodeAnswers(): Promise<boolean> {
  try {
    const response = await fetch(RPC_URL, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_chainId', params: [] }),
    });
    return response.ok;
  } catch {
    return false;
  }
}

function sleep(milliseconds: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, milliseconds);
  });
}

/** Resolves once the child exits with code 0, rejects otherwise. */
function completion(child: ChildProcess, label: string): Promise<void> {
  return new Promise((resolve, reject) => {
    child.once('error', reject);
    child.once('exit', (code) => {
      if (code === 0) resolve();
      else reject(new Error(`${label} failed with exit code ${String(code)}.`));
    });
  });
}

/**
 * Runs a pnpm command of the workspace. The command is a fixed string without user input, so
 * the shell, which finds pnpm on Windows and on POSIX systems alike, receives nothing foreign.
 */
function pnpm(command: string): Promise<void> {
  const child = spawn(`pnpm ${command}`, { cwd: packageDirectory, shell: true, stdio: 'inherit' });
  return completion(child, `pnpm ${command}`);
}

async function main(): Promise<void> {
  if (await nodeAnswers()) {
    throw new Error(
      `A node already answers at ${RPC_URL}. Stop it first, or deploy to it with: pnpm --filter @deeppull/contracts deploy:local`,
    );
  }

  const cli = await hardhatCli();
  console.log('Starting a Hardhat node with the cleartext FHEVM stack...');
  const node = spawn(process.execPath, [cli, 'node', '--port', String(RPC_PORT)], {
    cwd: packageDirectory,
    stdio: ['ignore', verbose ? 'inherit' : 'ignore', 'inherit'],
  });
  // An object, not a variable: the flag is set in a signal handler the type checker cannot see.
  const shutdown = { requested: false };
  const nodeExit = new Promise<number | null>((resolve) => {
    node.once('exit', resolve);
  });
  const stop = (): void => {
    shutdown.requested = true;
    node.kill();
  };
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);

  try {
    const deadline = Date.now() + READY_TIMEOUT_MS;
    while (!(await nodeAnswers())) {
      if (node.exitCode !== null) throw new Error('The Hardhat node stopped before it was ready.');
      if (Date.now() > deadline)
        throw new Error('The Hardhat node did not answer within a minute.');
      await sleep(POLL_MS);
    }

    console.log('Deploying the development season...');
    await completion(
      spawn(process.execPath, [cli, 'run', 'tasks/local-season.ts', '--network', 'localhost'], {
        cwd: packageDirectory,
        stdio: 'inherit',
        env: { ...process.env, LOCAL_TEST_CONTROLS: controls ? '1' : '0' },
      }),
      'The deployment',
    );

    console.log('Rebuilding @deeppull/fhe-client with the new season...');
    await pnpm('--filter @deeppull/fhe-client run codegen');
    await pnpm('--filter @deeppull/fhe-client run build');
  } catch (error) {
    stop();
    await nodeExit;
    throw error;
  }

  console.log(
    `\nThe local season is ready at ${RPC_URL}. Start the client with: pnpm dev\nPress Ctrl+C to stop the node.`,
  );
  const code = await nodeExit;
  if (!shutdown.requested && code !== 0) process.exitCode = code ?? 1;
}

await main();
