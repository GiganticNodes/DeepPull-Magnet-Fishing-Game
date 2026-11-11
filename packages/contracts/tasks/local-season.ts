import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';

import { network } from 'hardhat';

import DeepPullGameModule from '../ignition/modules/DeepPullGame.ts';
import LocalTestSeasonModule from '../ignition/modules/LocalTestSeason.ts';

/**
 * Deploys a development season to a local Hardhat node and records it for the client:
 *
 *   pnpm --filter @deeppull/contracts node           (in one terminal)
 *   pnpm --filter @deeppull/contracts deploy:local   (in another)
 *
 * The node runs the cleartext FHEVM stack: nothing is encrypted there. The season starts with
 * the current block, lasts 30 days, and takes 32 players, like the live season.
 */

const SEASON_NAME = 'dev';
const SEASON_SECONDS = 30n * 24n * 60n * 60n;
const PLAYER_CAP = 32;

const connection = await network.getOrCreate();
if (connection.networkName !== 'localhost') {
  throw new Error(
    `This script deploys a development season to the local node only. Run it with --network localhost, not ${connection.networkName}.`,
  );
}

const publicClient = await connection.viem.getPublicClient();
const block = await publicClient.getBlock();
const seasonStart = block.timestamp;
const seasonEnd = seasonStart + SEASON_SECONDS;

// LOCAL_TEST_CONTROLS=1 deploys the test harness, whose setters `local:grant` uses.
const controls = process.env.LOCAL_TEST_CONTROLS === '1';
const module = controls ? LocalTestSeasonModule : DeepPullGameModule;
const { game } = await connection.ignition.deploy(module, {
  parameters: { [module.id]: { seasonStart, seasonEnd, playerCap: PLAYER_CAP } },
  // A node that was restarted has forgotten every earlier deployment.
  deploymentId: `local-${seasonStart}`,
});
if (!(await game.read.tablesReady())) {
  throw new Error('The lake zone tables of the deployed season are not initialized.');
}

const deployment = {
  season: SEASON_NAME,
  network: 'localhost',
  chainId: await publicClient.getChainId(),
  game: game.address,
  seasonStart: Number(seasonStart),
  seasonEnd: Number(seasonEnd),
  playerCap: PLAYER_CAP,
  deployBlock: Number(block.number),
};
const directory = path.join(import.meta.dirname, '..', 'deployments', 'localhost');
await mkdir(directory, { recursive: true });
const file = path.join(directory, `${SEASON_NAME}.json`);
await writeFile(file, `${JSON.stringify(deployment, null, 2)}\n`, 'utf8');

console.log(
  `Season "${SEASON_NAME}" deployed at ${game.address}${controls ? ' with test controls' : ''}. Recorded in ${file}`,
);
