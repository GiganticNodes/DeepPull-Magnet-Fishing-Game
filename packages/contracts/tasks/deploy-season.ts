import path from 'node:path';
import { createInterface } from 'node:readline/promises';

import { config, network, tasks } from 'hardhat';
import type { EthereumProvider } from 'hardhat/types/providers';
import { formatEther } from 'viem';

import DeepPullGameModule from '../ignition/modules/DeepPullGame.ts';
import {
  PENDING_SEASON_FILE,
  deploymentFile,
  deploymentRecord,
  isDeployNetwork,
  readPendingSeason,
  refuseExistingDeployment,
  writeDeploymentRecord,
  writePendingSeason,
  type DeployNetwork,
} from './season-files.ts';
import {
  SeasonScriptStop,
  isoTime,
  resumeCheck,
  resumedWindow,
  seasonWindow,
  type PendingSeason,
  type SeasonName,
} from './season-window.ts';

/**
 * Runs `deploySeason` from a script entry. A deliberate stop prints its message alone and sets a
 * failing exit code; any other failure keeps its stack for Hardhat to report.
 */
export async function runSeasonDeployment(season: SeasonName): Promise<void> {
  try {
    await deploySeason(season);
  } catch (error) {
    if (!(error instanceof SeasonScriptStop)) throw error;
    console.error(`\n${error.message}`);
    process.exitCode = 1;
  }
}

/**
 * Deploys one season instance and records it for the client. The procedure, from the keystore
 * setup to the commit of the record, is docs/runbooks/season-deploy.md. Run it through the
 * package scripts, which build with the production profile:
 *
 *   pnpm --filter @deeppull/contracts deploy:showcase     (Sepolia)
 *   pnpm --filter @deeppull/contracts deploy:live         (Sepolia)
 *   pnpm --filter @deeppull/contracts rehearse:showcase   (a local node, LOCAL_RPC_URL)
 *   pnpm --filter @deeppull/contracts rehearse:live       (a local node, LOCAL_RPC_URL)
 *
 * Steps:
 * 1. Refuses when `deployments/<network>/<season>.json` exists, before anything is sent.
 * 2. Works out the window: the season starts at the latest block, or at `SEASON_START`, and
 *    lasts its length from `@deeppull/game-data` (design ruling 1). The window is kept in the
 *    Ignition folder of the deployment, so a run that was interrupted resumes with the same
 *    constructor arguments when the same command is run again.
 * 3. On Sepolia, asks for a confirmation after showing the plan.
 * 4. Deploys the Ignition module: the nine libraries, the game, and the 12 lake zone tables.
 * 5. Checks the deployed window and the tables on chain, then writes the record.
 * 6. On Sepolia, verifies the game and its libraries on Etherscan.
 *
 * It prints addresses, hashes, and public parameters only, never a key or the RPC address. The
 * deployer is the owner, whose only power is to pause new gameplay actions (CLAUDE.md 7.15).
 */
export async function deploySeason(season: SeasonName): Promise<void> {
  const connection = await network.getOrCreate();
  const target = connection.networkName;
  if (!isDeployNetwork(target)) {
    throw new SeasonScriptStop(
      `A season is deployed to sepolia, or rehearsed on localhost, not on ${target}. Nothing was sent.`,
    );
  }

  const file = deploymentFile(target, season);
  await refuseExistingDeployment(file, target, season);

  const publicClient = await connection.viem.getPublicClient();
  const chainId = await publicClient.getChainId();
  const configuredChainId = connection.networkConfig.chainId;
  if (configuredChainId !== undefined && chainId !== configuredChainId) {
    throw new SeasonScriptStop(
      `The ${target} endpoint serves chain ${chainId}, not chain ${configuredChainId}. Nothing was sent.`,
    );
  }
  const [deployer] = await connection.viem.getWalletClients();
  if (deployer === undefined) {
    throw new SeasonScriptStop(`The ${target} network has no deployer account. Nothing was sent.`);
  }

  const deploymentId = await ignitionDeploymentId(target, season, connection.provider);
  const pendingFile = path.join(
    config.paths.ignition,
    'deployments',
    deploymentId,
    PENDING_SEASON_FILE,
  );
  const stored = await readPendingSeason(pendingFile, season);
  let pending: PendingSeason;
  if (stored === undefined) {
    const block = await publicClient.getBlock();
    pending = { season, ...seasonWindow(season, block.timestamp), deployBlock: block.number };
  } else {
    pending = { ...stored, ...resumedWindow(stored) };
    const now = (await publicClient.getBlock()).timestamp;
    const check = resumeCheck(pending, now);
    if (check === 'ended') {
      throw new SeasonScriptStop(
        `The window stored for the ${season} deployment ended at ${isoTime(pending.seasonEnd)}. Wipe Ignition deployment ${deploymentId} as docs/runbooks/season-deploy.md describes and deploy again. Nothing was sent.`,
      );
    }
    if (check === 'late') {
      console.warn(
        `Warning: more than a quarter of the stored ${season} window has passed (it started at ${isoTime(pending.seasonStart)}).`,
      );
    }
  }

  const balance = await publicClient.getBalance({ address: deployer.account.address });
  console.log(
    [
      '',
      `Season            ${season}${stored === undefined ? '' : ' (resuming the deployment started earlier)'}`,
      `Network           ${target} (chain ${chainId})`,
      `Deployer          ${deployer.account.address} (${formatEther(balance)} ETH)`,
      `Season start      ${isoTime(pending.seasonStart)} (${pending.seasonStart})`,
      `Season end        ${isoTime(pending.seasonEnd)} (${pending.seasonEnd})`,
      `Player cap        ${pending.playerCap}`,
      `Ignition id       ${deploymentId}`,
      `Record            ${path.relative(process.cwd(), file)}`,
      '',
    ].join('\n'),
  );

  if (
    target === 'sepolia' &&
    !(await confirmed(`Deploy the ${season} season to Sepolia? (y/N) `))
  ) {
    console.log('Deployment cancelled. Nothing was sent.');
    process.exitCode = 1;
    return;
  }
  if (stored === undefined) await writePendingSeason(pendingFile, pending);

  const contracts = await connection.ignition.deploy(DeepPullGameModule, {
    parameters: {
      [DeepPullGameModule.id]: {
        seasonStart: pending.seasonStart,
        seasonEnd: pending.seasonEnd,
        playerCap: pending.playerCap,
      },
    },
    deploymentId,
    displayUi: true,
  });
  const { game } = contracts;

  const [seasonStart, seasonEnd, playerCap] = await game.read.season();
  if (
    seasonStart !== pending.seasonStart ||
    seasonEnd !== pending.seasonEnd ||
    playerCap !== pending.playerCap
  ) {
    throw new Error(
      `The game at ${game.address} holds another window than the one it was deployed with. No record was written.`,
    );
  }
  if (!(await game.read.tablesReady())) {
    throw new Error(
      `The lake zone tables of the game at ${game.address} are not initialized. No record was written.`,
    );
  }
  await writeDeploymentRecord(file, deploymentRecord(pending, target, chainId, game.address));

  await tasks.getTask(['ignition', 'transactions']).run({ deploymentId });
  console.log(`The ${season} season is deployed on ${target}.`);
  for (const [name, contract] of Object.entries(contracts)) {
    console.log(`  ${name.padEnd(16)} ${contract.address}`);
  }
  console.log(`Recorded in ${path.relative(process.cwd(), file)}`);

  if (target === 'sepolia') {
    await verifyOnEtherscan(deploymentId, season);
  } else {
    console.log('Etherscan verification runs on Sepolia only.');
  }
}

/**
 * The Ignition deployment id. On Sepolia it names the season, and its folder is committed with
 * the record. A local node forgets everything when it stops, so a rehearsal also names the node
 * instance, as Ignition does for its own local deployments.
 */
async function ignitionDeploymentId(
  target: DeployNetwork,
  season: SeasonName,
  provider: EthereumProvider,
): Promise<string> {
  if (target === 'sepolia') return `sepolia-${season}`;
  const metadata: unknown = await provider.request({ method: 'hardhat_metadata' });
  const instanceId =
    typeof metadata === 'object' &&
    metadata !== null &&
    'instanceId' in metadata &&
    typeof metadata.instanceId === 'string'
      ? metadata.instanceId
      : undefined;
  if (instanceId === undefined) {
    throw new Error('The local node does not report its instance. Is it a Hardhat node?');
  }
  return `local-${season}-${instanceId.replace(/^0x/, '').slice(0, 12)}`;
}

/** Asks a yes or no question on the terminal. Anything but yes, or no terminal, is a no. */
async function confirmed(question: string): Promise<boolean> {
  const prompt = createInterface({ input: process.stdin, output: process.stdout });
  try {
    const closed = new Promise<string>((resolve) => {
      prompt.once('close', () => {
        resolve('');
      });
    });
    const answer = await Promise.race([prompt.question(question).catch(() => ''), closed]);
    return /^(y|yes)$/i.test(answer.trim());
  } finally {
    prompt.close();
  }
}

/**
 * Verifies every contract of the Ignition deployment (the game and its nine libraries, with their
 * constructor arguments and links) on Etherscan, the only explorer enabled in hardhat.config.ts.
 * The season is deployed and recorded whatever happens here; a failure is reported with the
 * command that retries it.
 */
async function verifyOnEtherscan(deploymentId: string, season: SeasonName): Promise<void> {
  const retry = `pnpm --filter @deeppull/contracts verify:${season}`;
  const previousExitCode = process.exitCode;
  process.exitCode = undefined;
  try {
    await tasks.getTask(['ignition', 'verify']).run({ deploymentId, force: false });
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
  // The verify task reports a failed contract through the exit code, not by throwing.
  const failed = process.exitCode !== undefined && process.exitCode !== 0;
  if (failed) {
    console.error(
      `\nEtherscan verification did not finish. The season is deployed and recorded. Retry with: ${retry}`,
    );
  } else {
    process.exitCode = previousExitCode;
    console.log('\nThe game and its libraries are verified on Etherscan.');
  }
}
