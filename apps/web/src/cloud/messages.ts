import { getAddress, type Address } from 'viem';
import { createSiweMessage, generateSiweNonce } from 'viem/siwe';

/**
 * The two messages the wallet signs to turn on "Sync across devices"
 * (docs/adr/0024-hybrid-supabase.md): the sign-in with Ethereum message (EIP-4361) that Supabase
 * Auth verifies, and the fixed message whose signature derives the key of the sealed cache.
 * Neither is ever signed by the session key, and neither is asked for without a click.
 */

/** The page the sign-in is for. Only its origin and path are used: never a query or fragment. */
export interface SignInPage {
  /** `location.host`, the EIP-4361 domain. */
  readonly host: string;
  /** `location.origin`. */
  readonly origin: string;
  /** `location.pathname`. */
  readonly pathname: string;
}

/** The statement of the sign-in message. One line, as EIP-4361 requires. */
export const SIGN_IN_STATEMENT =
  'Sync my Deep Pull settings and progress across devices. This sends nothing and costs nothing.';

/** How long a sign-in message stays valid, in milliseconds. */
export const SIGN_IN_VALID_MS = 10 * 60_000;

export interface SignInMessageInput {
  readonly address: Address;
  readonly chainId: number;
  readonly page: SignInPage;
  readonly issuedAt: Date;
  /** Random, letters and digits only (EIP-4361). Generated when left out. */
  readonly nonce?: string;
}

/**
 * The EIP-4361 message the wallet signs to sign in. The URI is the page without its query or
 * fragment, so a judge link's key (kept in the fragment) can never reach the auth server.
 */
export function signInMessage(input: SignInMessageInput): string {
  return createSiweMessage({
    address: getAddress(input.address),
    chainId: input.chainId,
    domain: input.page.host,
    uri: `${input.page.origin}${input.page.pathname}`,
    version: '1',
    nonce: input.nonce ?? generateSiweNonce(),
    issuedAt: input.issuedAt,
    expirationTime: new Date(input.issuedAt.getTime() + SIGN_IN_VALID_MS),
    statement: SIGN_IN_STATEMENT,
  });
}

/** The first line of the sealed cache message. A new version means a new key. */
export const CACHE_KEY_MESSAGE_TITLE = 'Deep Pull sealed cache v1';

/** Whose sealed cache a key opens: one wallet in one season instance on one chain. */
export interface CacheOwner {
  readonly chainId: number;
  /** The game contract, any letter case. */
  readonly game: string;
  /** The wallet, any letter case. */
  readonly wallet: string;
}

/**
 * The fixed message whose signature derives the sealed cache key. It never changes for an owner:
 * a wallet that signs deterministically (RFC 6979) gives the same key on every device.
 */
export function cacheKeyMessage(owner: CacheOwner): string {
  return [
    CACHE_KEY_MESSAGE_TITLE,
    `Chain ID: ${owner.chainId.toString()}`,
    `Game: ${owner.game.toLowerCase()}`,
    `Wallet: ${owner.wallet.toLowerCase()}`,
    '',
    'Signing lets this browser open the game values it saved for you. Only your wallet can make this key. It sends nothing and costs nothing.',
  ].join('\n');
}
