import { readFile } from 'node:fs/promises';
import path from 'node:path';

import { network } from 'hardhat';
import { getAddress, isAddress } from 'viem';

/**
 * Gives a test wallet coins or treasure maps on a local season started with test controls:
 *
 *   pnpm dev:local --controls                                   (once)
 *   $env:GRANT_COINS = '5000'; pnpm --filter @deeppull/contracts local:grant
 *   $env:GRANT_MAPS = '2'; pnpm --filter @deeppull/contracts local:grant
 *
 * GRANT_WALLET picks the wallet; the default is the local test wallet of the client (Hardhat
 * account 1). The wallet has to be registered: registration sets the starting balance. The
 * values replace the encrypted balance and map counter, with the grants of the ACL matrix.
 */

const LOCAL_TEST_WALLET = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8';

const connection = await network.getOrCreate();
if (connection.networkName !== 'localhost') {
  throw new Error(`Test controls exist on the local node only, not on ${connection.networkName}.`);
}

const file = path.join(import.meta.dirname, '..', 'deployments', 'localhost', 'dev.json');
const deployment = JSON.parse(await readFile(file, 'utf8')) as { game?: unknown };
if (typeof deployment.game !== 'string' || !isAddress(deployment.game)) {
  throw new Error(`${file} names no game. Start a local season first: pnpm dev:local --controls`);
}

const walletInput = process.env.GRANT_WALLET ?? LOCAL_TEST_WALLET;
if (!isAddress(walletInput)) throw new Error('GRANT_WALLET is not an address.');
const wallet = getAddress(walletInput);

/** A whole number from an environment variable, or undefined when it is not set. */
function amount(name: string, max: bigint): bigint | undefined {
  const raw = process.env[name];
  if (raw === undefined || raw === '') return undefined;
  if (!/^\d+$/.test(raw) || BigInt(raw) > max) throw new Error(`${name} must be 0 to ${max}.`);
  return BigInt(raw);
}

const coins = amount('GRANT_COINS', 2n ** 63n);
const maps = amount('GRANT_MAPS', 255n);
if (coins === undefined && maps === undefined) {
  throw new Error('Set GRANT_COINS, GRANT_MAPS, or both.');
}

const game = await connection.viem.getContractAt('DeepPullGameHarness', deployment.game);
const publicClient = await connection.viem.getPublicClient();
const profile = await game.read.getPlayer([wallet]);
if (!profile.registered) throw new Error(`${wallet} is not registered in the local season.`);

try {
  if (coins !== undefined) {
    await publicClient.waitForTransactionReceipt({
      hash: await game.write.setCoins([wallet, coins]),
    });
    console.log(`${wallet} now holds ${coins} coins.`);
  }
  if (maps !== undefined) {
    await publicClient.waitForTransactionReceipt({
      hash: await game.write.setMapCount([wallet, Number(maps)]),
    });
    console.log(`${wallet} now holds ${maps} treasure maps.`);
  }
} catch (error) {
  throw new Error(
    'The local season has no test controls. Start it with: pnpm dev:local --controls',
    { cause: error },
  );
}
