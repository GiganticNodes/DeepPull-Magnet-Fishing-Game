import { BEGINNER_LUCK_CASTS, LAKE_IDS, TABLE_SLOTS } from '@deeppull/game-data';
import type { NetworkConnection } from 'hardhat/types/network';

import { LAKE_TABLES_LIBRARY } from './tables.ts';

/** Fully qualified name under which Hardhat 3 links the player logic library. */
export const PLAYER_LOGIC_LIBRARY = 'project/contracts/logic/PlayerLogic.sol:PlayerLogic';

/** Fully qualified name under which Hardhat 3 links the cast logic library. */
export const CAST_LOGIC_LIBRARY = 'project/contracts/logic/CastLogic.sol:CastLogic';

/** Fully qualified name under which Hardhat 3 links the shop logic library. */
export const SHOP_LOGIC_LIBRARY = 'project/contracts/logic/ShopLogic.sol:ShopLogic';

/** Fully qualified name under which Hardhat 3 links the reveal logic library. */
export const REVEAL_LOGIC_LIBRARY = 'project/contracts/logic/RevealLogic.sol:RevealLogic';

/** Fully qualified name under which Hardhat 3 links the museum logic library. */
export const MUSEUM_LOGIC_LIBRARY = 'project/contracts/logic/MuseumLogic.sol:MuseumLogic';

/** Fully qualified name under which Hardhat 3 links the town logic library. */
export const TOWN_LOGIC_LIBRARY = 'project/contracts/logic/TownLogic.sol:TownLogic';

/** Fully qualified name under which Hardhat 3 links the lakebed logic library. */
export const LAKEBED_LOGIC_LIBRARY = 'project/contracts/logic/LakebedLogic.sol:LakebedLogic';

/** Fully qualified name under which Hardhat 3 links the container logic library. */
export const CONTAINER_LOGIC_LIBRARY = 'project/contracts/logic/ContainerLogic.sol:ContainerLogic';

export const DAY = 86_400n;

export interface GameOptions {
  /** Seconds from now until the season starts. Default 0: the season is running. */
  readonly startsInSeconds?: bigint;
  /** Season length in seconds. Default 30 days. */
  readonly lengthSeconds?: bigint;
  /** Registered players the season accepts. Default 32. */
  readonly playerCap?: number;
  /** Store the leaves of all 16 lake tables after deployment. Default true. */
  readonly initTables?: boolean;
}

/** Deploys the libraries and the test harness of the game for one season. */
export async function deployGame(connection: NetworkConnection, options: GameOptions = {}) {
  const { viem, networkHelpers } = connection;
  const now = BigInt(await networkHelpers.time.latest());
  const seasonStart = now + (options.startsInSeconds ?? 0n);
  const seasonEnd = seasonStart + (options.lengthSeconds ?? 30n * DAY);

  const lakeTables = await viem.deployContract('LakeTables');
  const playerLogic = await viem.deployContract('PlayerLogic');
  const castLogic = await viem.deployContract('CastLogic', [], {
    libraries: { [LAKE_TABLES_LIBRARY]: lakeTables.address },
  });
  const shopLogic = await viem.deployContract('ShopLogic');
  const containerLogic = await viem.deployContract('ContainerLogic');
  const lakebedLogic = await viem.deployContract('LakebedLogic', [], {
    libraries: { [LAKE_TABLES_LIBRARY]: lakeTables.address },
  });
  const townLogic = await viem.deployContract('TownLogic');
  const museumLogic = await viem.deployContract('MuseumLogic');
  const revealLogic = await viem.deployContract('RevealLogic', [], {
    libraries: { [LAKE_TABLES_LIBRARY]: lakeTables.address },
  });
  const game = await viem.deployContract(
    'DeepPullGameHarness',
    [seasonStart, seasonEnd, options.playerCap ?? 32],
    {
      libraries: {
        [LAKE_TABLES_LIBRARY]: lakeTables.address,
        [PLAYER_LOGIC_LIBRARY]: playerLogic.address,
        [CAST_LOGIC_LIBRARY]: castLogic.address,
        [SHOP_LOGIC_LIBRARY]: shopLogic.address,
        [CONTAINER_LOGIC_LIBRARY]: containerLogic.address,
        [LAKEBED_LOGIC_LIBRARY]: lakebedLogic.address,
        [TOWN_LOGIC_LIBRARY]: townLogic.address,
        [MUSEUM_LOGIC_LIBRARY]: museumLogic.address,
        [REVEAL_LOGIC_LIBRARY]: revealLogic.address,
      },
    },
  );

  if (options.initTables ?? true) {
    for (const lakeId of LAKE_IDS) {
      for (const slot of TABLE_SLOTS) {
        await game.write.initLakeZone([lakeId, slot]);
      }
    }
  }
  return { game, lakeTables, playerLogic, seasonStart, seasonEnd };
}

/**
 * Moves players past beginner luck (ADR 0017), so their casts hook or miss the planted cell. Call
 * it right after registration, before any cast.
 */
export async function skipBeginnerLuck(game: Game, ...players: `0x${string}`[]): Promise<void> {
  for (const player of players) {
    await game.write.setCastCount([player, BEGINNER_LUCK_CASTS]);
  }
}

/** The test accounts by role. Account 0 deploys the contracts and owns the game. */
export async function namedWallets(connection: NetworkConnection) {
  const clients = await connection.viem.getWalletClients();
  const at = (index: number) => {
    const client = clients[index];
    if (client === undefined) throw new Error(`The test network has no account ${index}.`);
    return client;
  };
  return {
    owner: at(0),
    alice: at(1),
    bob: at(2),
    carol: at(3),
    aliceKey: at(4),
    bobKey: at(5),
    spareKey: at(6),
    stranger: at(7),
  };
}

/** The game harness that `deployGame` returns. */
export type Game = Awaited<ReturnType<typeof deployGame>>['game'];

/** One of the test accounts. */
export type Wallet = Awaited<ReturnType<typeof namedWallets>>['alice'];

/**
 * Requests a purchase as `sender` (the player's wallet or session key) and finalizes it with the
 * proof of its success flag. Returns whether the coins covered the price.
 */
export async function purchase(
  connection: NetworkConnection,
  game: Game,
  player: `0x${string}`,
  sender: Wallet,
  sku: number,
  quantity = 1,
): Promise<boolean> {
  await game.write.requestPurchase([sku, quantity], { account: sender.account });
  const [, id, , , ebool] = await game.read.pendingPurchaseOf([player]);
  const { clearValue, checkSignaturesArgs: proof } =
    await connection.fhevm.helpers.decryptPublicBoolWithSignatures({ ebool });
  await game.write.finalizePurchase([
    player,
    id,
    proof.abiEncodedCleartexts,
    proof.decryptionProof,
  ]);
  return clearValue;
}

/**
 * The KMS proof for publicly decryptable handles: their cleartexts, ABI encoded in the order
 * given, and the signatures a contract checks with `FHE.checkSignatures`.
 */
export async function publicProof(
  connection: NetworkConnection,
  handles: readonly `0x${string}`[],
): Promise<{ cleartexts: `0x${string}`; proof: `0x${string}` }> {
  const { checkSignaturesArgs } = await connection.fhevm.client.decryptPublicValuesWithSignatures({
    encryptedValues: handles,
  });
  return {
    cleartexts: checkSignaturesArgs.abiEncodedCleartexts,
    proof: checkSignaturesArgs.decryptionProof,
  };
}

/** The current block timestamp. */
export async function latestTime(connection: NetworkConnection): Promise<bigint> {
  return BigInt(await connection.networkHelpers.time.latest());
}
