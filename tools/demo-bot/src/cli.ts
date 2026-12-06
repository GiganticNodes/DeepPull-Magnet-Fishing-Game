import process from 'node:process';

import { loadRootEnv, rootEnvFile } from '@deeppull/config/env';
import {
  createNodeDecryption,
  gameNetwork,
  getSeasonInstance,
  type GameNetwork,
  type NodeDecryption,
  type SeasonInstance,
} from '@deeppull/fhe-client/node';
import { createPublicClient, formatEther, http, type PublicClient } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';

import { blockClock, fastForwardClock, type ChainClock } from './clock.ts';
import { BOT_ENV_NAMES, ConfigError, parseConfig, type BotConfig } from './config.ts';
import { parsePlayer } from './facts.ts';
import { createGame } from './game.ts';
import { describeError, walletLogger } from './log.ts';
import { describeKit, describePlace, describeProgress } from './report.ts';
import { TARGET_PLANS } from './targets.ts';
import { WalletBot, type RunEnd } from './wallet-bot.ts';

/**
 * The demo bot (`pnpm --filter @deeppull/demo-bot start`): plays every wallet of
 * BOT_PRIVATE_KEYS to its stage of BOT_TARGETS, one loop per wallet, through the same contract
 * functions as any player. `--status` prints the public state of the wallets and plays nothing.
 * `--fast-forward` (local node only) skips waits by advancing the node's clock.
 *
 * Ctrl+C stops after the move in progress; a second Ctrl+C stops at once. A purchase stopped
 * between its two steps is finished at the next start.
 */

function write(line: string): void {
  console.log(line);
}

function seasonOf(config: BotConfig): SeasonInstance {
  const instance = getSeasonInstance(config.season, config.network);
  if (instance === undefined) {
    throw new ConfigError(
      `@deeppull/fhe-client knows no season "${config.season}" on ${config.network}. ` +
        'Run pnpm build after its deployment file exists under packages/contracts/deployments.',
    );
  }
  return instance;
}

async function clockFor(
  config: BotConfig,
  client: PublicClient,
  network: GameNetwork,
): Promise<ChainClock> {
  if (config.fastForward) {
    // Config allows fast forward on localhost only, and the clock checks the node itself.
    return fastForwardClock(client, network, config.rpcUrl ?? '');
  }
  // A local node mines on demand: its pending block carries the time of the next transaction.
  return blockClock(client, network.name === 'localhost');
}

async function printStatus(
  config: BotConfig,
  instance: SeasonInstance,
  network: GameNetwork,
  client: PublicClient,
): Promise<void> {
  for (const plan of config.wallets) {
    const account = privateKeyToAccount(plan.key);
    const game = createGame(instance, network, client, account);
    const [balance, raw, pending] = await Promise.all([
      game.balance(),
      game.player(),
      game.pendingPurchase(),
    ]);
    const player = parsePlayer(raw);
    const log = walletLogger(account.address, write);
    if (player === undefined) {
      log.info(
        `${account.address}: not registered, ${formatEther(balance)} ETH, target ${plan.target}`,
      );
      continue;
    }
    log.info(
      `${account.address}: ${formatEther(balance)} ETH, ${describeProgress(plan.target, TARGET_PLANS[plan.target], player)}, ` +
        `at ${describePlace(player)}; ${describeKit(player)}${pending === undefined ? '' : '; a purchase waits for its proof'}`,
    );
  }
}

async function play(
  config: BotConfig,
  instance: SeasonInstance,
  network: GameNetwork,
  client: PublicClient,
): Promise<RunEnd[]> {
  const clock = await clockFor(config, client, network);
  const controller = new AbortController();
  let interrupts = 0;
  const onInterrupt = (): void => {
    interrupts += 1;
    if (interrupts === 1) {
      write('Stopping after the move in progress. Press Ctrl+C again to stop at once.');
      controller.abort(new Error('Stopped by the operator.'));
    } else {
      process.exit(130);
    }
  };
  process.on('SIGINT', onInterrupt);
  process.on('SIGTERM', onInterrupt);

  const decryptions: NodeDecryption[] = [];
  try {
    const bots = config.wallets.map((plan) => {
      const account = privateKeyToAccount(plan.key);
      const decryption = createNodeDecryption({ network, account, contract: instance.game });
      decryptions.push(decryption);
      return new WalletBot({
        game: createGame(instance, network, client, account),
        decryption,
        clock,
        target: plan.target,
        plan: TARGET_PLANS[plan.target],
        log: walletLogger(account.address, write),
      });
    });
    // Every wallet finishes on its own: one that fails never cuts the others mid move.
    const settled = await Promise.allSettled(bots.map((bot) => bot.run(controller.signal)));
    return settled.map((result): RunEnd =>
      result.status === 'fulfilled' ? result.value : 'failed',
    );
  } finally {
    // Nothing may still use a decryption once it is shut down.
    controller.abort(new Error('The bot is shutting down.'));
    for (const decryption of decryptions) decryption.dispose();
    process.off('SIGINT', onInterrupt);
    process.off('SIGTERM', onInterrupt);
  }
}

async function main(): Promise<void> {
  // The single root `.env` (docs/adr/0012-single-root-env.md); a variable set in the shell wins.
  const envFile = rootEnvFile(import.meta.dirname);
  if (envFile !== undefined) loadRootEnv(process.env, envFile, BOT_ENV_NAMES);
  const config = parseConfig(process.env, process.argv.slice(2));
  const instance = seasonOf(config);
  const network = gameNetwork(config.network, config.rpcUrl);
  const client = createPublicClient({ chain: network.chain, transport: http() });
  const chainId = await client.getChainId();
  if (chainId !== instance.chainId) {
    throw new ConfigError(
      `The RPC endpoint serves chain ${chainId}, but season "${instance.season}" lives on chain ${instance.chainId}.`,
    );
  }
  write(
    `Season "${instance.season}" on ${network.name} at ${instance.game}, ${config.wallets.length} wallet(s)` +
      `${config.fastForward ? ', fast forward on the local node' : ''}.`,
  );

  if (config.statusOnly) {
    await printStatus(config, instance, network, client);
    return;
  }
  const ends = await play(config, instance, network, client);
  write(`Finished: ${ends.join(', ')}.`);
  if (ends.some((end) => end === 'failed' || end === 'outOfGas')) process.exitCode = 1;
}

try {
  await main();
} catch (error) {
  // A config error is written for the operator; anything else is shortened, without URLs.
  write(error instanceof ConfigError ? error.message : `The bot stopped: ${describeError(error)}`);
  process.exitCode = 1;
}
