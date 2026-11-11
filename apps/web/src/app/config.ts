import type { NetworkName } from '@deeppull/fhe-client';
import { SESSION_MAX_SECONDS } from '@deeppull/game-data';
import { parseEther } from 'viem';

/** Client settings that are not game rules. Game rules come from `@deeppull/game-data`. */

const SECONDS_PER_HOUR = 60 * 60;

/**
 * How long a new session key may play: an hour less than the contract allows, so that a
 * transaction mined a little late does not push the expiry past the limit.
 */
export const SESSION_SECONDS = SESSION_MAX_SECONDS - SECONDS_PER_HOUR;

/**
 * ETH the wallet sends to the session key with `register` or `setSession`, to pay for the
 * gameplay transactions. The Sepolia amount is provisional: it is fixed once `GAS.md` holds
 * Sepolia measurements (PRD 12.8).
 */
export const SESSION_GAS_MONEY: Readonly<Record<NetworkName, bigint>> = {
  sepolia: parseEther('0.05'),
  localhost: parseEther('1'),
};

/**
 * Account 1 of a Hardhat node, offered as a test wallet when the season runs on a local node.
 * The node signs for it; the account is public knowledge and worthless on any real network.
 */
export const LOCAL_TEST_WALLET = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8';

/** How often the public state of the player is read again, in milliseconds. */
export const PLAYER_REFRESH_MS = 4_000;

/** How often the casts of other players at the shared lake are read again, in milliseconds. */
export const SHARED_LAKE_REFRESH_MS = 10_000;

/** How often the gas money of the session key is read again, in milliseconds. */
export const SESSION_GAS_REFRESH_MS = 12_000;

/**
 * The shortest time between two blocks of a network, in seconds. A search for recent events
 * uses it to turn a time span into a number of blocks that is sure to cover it. Sepolia has
 * 12 second slots; a local Hardhat node mines on demand with timestamps at least 1 second
 * apart.
 */
export const MIN_BLOCK_SECONDS: Readonly<Record<NetworkName, number>> = {
  sepolia: 12,
  localhost: 1,
};

/**
 * Blocks one log query may span. Public Sepolia endpoints refuse wide ranges, so a season is
 * read in chunks of 10,000 blocks. A local node answers any range.
 */
export const LOG_CHUNK_BLOCKS: Readonly<Record<NetworkName, bigint | undefined>> = {
  sepolia: 10_000n,
  localhost: undefined,
};
