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
 * Gas budgeted for the wallet transaction that sets up a session, in the funds check before
 * it is sent (PRD 8.19). `packages/contracts/GAS.md` measures `register` at 390,258 gas and
 * `setSession` at 69,666 on the mock; the budget leaves headroom for the gas limit a wallet
 * sets above its estimate.
 */
export const SESSION_SETUP_GAS: Readonly<Record<'register' | 'renew', bigint>> = {
  register: 500_000n,
  renew: 100_000n,
};

/** A public faucet that hands out test ETH. */
export interface Faucet {
  readonly name: string;
  readonly url: string;
}

/**
 * Sepolia faucets the funds check links when the wallet holds too little ETH. Both are run by
 * well known infrastructure providers (Google Cloud and Alchemy); their pages were checked on
 * November 11, 2026. A local node needs no faucet: its accounts are funded.
 */
export const SEPOLIA_FAUCETS: readonly Faucet[] = [
  {
    name: 'Google Cloud Web3 faucet',
    url: 'https://cloud.google.com/application/web3/faucet/ethereum/sepolia',
  },
  { name: 'Alchemy Sepolia faucet', url: 'https://www.alchemy.com/faucets/ethereum-sepolia' },
];

/** How often the funds check reads the wallet balance again, in milliseconds. */
export const WALLET_BALANCE_REFRESH_MS = 10_000;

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
 * Blocks one log query spans (`chain/log-pager.ts`). Sepolia endpoints limit log queries in
 * different ways (Alchemy's free tier answers 10 blocks at most), so the first page is small,
 * every answered page doubles the next one up to `max`, and a refused range halves it or takes
 * the size the endpoint names. A local node answers any range at once.
 */
export const LOG_PAGE_BLOCKS: Readonly<
  Record<NetworkName, { readonly initial: bigint | undefined; readonly max: bigint | undefined }>
> = {
  sepolia: { initial: 10n, max: 10_000n },
  localhost: { initial: undefined, max: undefined },
};

/**
 * Newest blocks whose logs are read again on every refresh of the event lists, so a block that
 * a reorganization replaced leaves no stale event behind.
 */
export const LOG_SETTLE_BLOCKS = 3n;
