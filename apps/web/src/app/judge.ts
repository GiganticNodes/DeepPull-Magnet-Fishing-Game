import type { Address, Hex } from 'viem';
import { privateKeyToAccount, type PrivateKeyAccount } from 'viem/accounts';

/**
 * Judge links (PRD 18.3): `/play#judge=<private key>` opens the game as a pre-progressed judge
 * wallet. The key travels in the URL fragment, which the browser never sends to a server. The
 * client reads it once at startup, removes it from the address bar before anything else runs,
 * and keeps the account in memory only. The key is never logged, stored, put in a query string,
 * or sent anywhere: the judge wallet signs locally, like a browser wallet would.
 *
 * The fragment is read as `name=value` entries joined by `&`. Every `judge` entry is removed
 * (the name is compared without letter case, so a mistyped `Judge=` leaves no key behind);
 * the other entries stay in the address bar in their order and spelling, and empty entries are
 * dropped. A fragment left empty is dropped together with its `#`.
 */

/** The name of the fragment entry that carries the key of a judge link. */
export const JUDGE_PARAMETER = 'judge';

/** The order of the secp256k1 group: a private key is a number from 1 to this, exclusive. */
const SECP256K1_ORDER = 0xfffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141n;

/** 32 bytes in hex, with or without the `0x` prefix. */
const PRIVATE_KEY_DIGITS = /^(?:0[xX])?([0-9a-fA-F]{64})$/;

/** What the fragment of a page address says about a judge link. */
export type JudgeFragment =
  | { readonly kind: 'none' }
  /** One `judge` entry with a usable key. `rest` is the fragment without it. */
  | { readonly kind: 'key'; readonly privateKey: Hex; readonly rest: string }
  /** A `judge` entry without a usable key, or more than one. `rest` is the fragment without them. */
  | { readonly kind: 'invalid'; readonly rest: string };

/** The key of a `judge` entry, or undefined when it is not a usable secp256k1 private key. */
function privateKeyOf(value: string): Hex | undefined {
  let decoded: string;
  try {
    decoded = decodeURIComponent(value);
  } catch {
    return undefined;
  }
  const digits = PRIVATE_KEY_DIGITS.exec(decoded)?.[1];
  if (digits === undefined) return undefined;
  const scalar = BigInt(`0x${digits}`);
  if (scalar === 0n || scalar >= SECP256K1_ORDER) return undefined;
  return `0x${digits.toLowerCase()}`;
}

/**
 * Reads the judge entry of a URL fragment.
 *
 * @param hash `location.hash`, with or without its leading `#`.
 */
export function parseJudgeFragment(hash: string): JudgeFragment {
  const fragment = hash.startsWith('#') ? hash.slice(1) : hash;
  if (fragment === '') return { kind: 'none' };

  const kept: string[] = [];
  const values: string[] = [];
  for (const entry of fragment.split('&')) {
    const separator = entry.indexOf('=');
    const name = separator === -1 ? entry : entry.slice(0, separator);
    if (name.toLowerCase() === JUDGE_PARAMETER) {
      values.push(separator === -1 ? '' : entry.slice(separator + 1));
    } else {
      kept.push(entry);
    }
  }
  if (values.length === 0) return { kind: 'none' };

  const rest = kept.filter((entry) => entry !== '').join('&');
  const [value] = values;
  const privateKey = values.length === 1 && value !== undefined ? privateKeyOf(value) : undefined;
  return privateKey === undefined ? { kind: 'invalid', rest } : { kind: 'key', privateKey, rest };
}

/** The address of the page without its judge entry: path, query, and the rest of the fragment. */
export function addressWithoutJudge(
  location: Pick<Location, 'pathname' | 'search'>,
  rest: string,
): string {
  return `${location.pathname}${location.search}${rest === '' ? '' : `#${rest}`}`;
}

/**
 * The judge wallet of this tab. The account lives in this object only, and `forget` drops it:
 * from then on the wallet signs nothing, and the page has to be opened with the link again.
 */
export interface JudgeWallet {
  /** The public address of the judge wallet. It stays known after the key is forgotten. */
  readonly address: Address;
  /** The local account of the key, or undefined once it was forgotten. */
  account(): PrivateKeyAccount | undefined;
  /** Drops the account from memory. The first call runs the `onForget` listeners. */
  forget(): void;
  /** Runs `listener` once, when the account is forgotten. */
  onForget(listener: () => void): void;
}

/** Holds a judge account in memory until it is forgotten. */
export function holdJudgeWallet(account: PrivateKeyAccount): JudgeWallet {
  let held: PrivateKeyAccount | undefined = account;
  const listeners: (() => void)[] = [];
  return {
    address: account.address,
    account: () => held,
    forget: () => {
      if (held === undefined) return;
      held = undefined;
      for (const listener of listeners.splice(0)) listener();
    },
    onForget: (listener) => {
      listeners.push(listener);
    },
  };
}

/** What a page load found in its address. */
export type JudgeLink =
  | { readonly kind: 'none' }
  /** A judge entry that was removed without being used. The notice names no part of it. */
  | { readonly kind: 'invalid' }
  | { readonly kind: 'judge'; readonly wallet: JudgeWallet };

export const NO_JUDGE_LINK: JudgeLink = { kind: 'none' };

/** The parts of `window` a judge link touches. */
export interface JudgePage {
  readonly location: Pick<Location, 'pathname' | 'search' | 'hash'>;
  readonly history: Pick<History, 'state' | 'replaceState'>;
}

/** The parts of `window` that watch for a judge link pasted into an open tab. */
export interface JudgeWatchPage {
  readonly location: Pick<Location, 'hash' | 'reload'>;
  addEventListener(type: 'hashchange', listener: () => void): void;
}

/**
 * Reloads the page when a judge entry arrives in the fragment of a page that is already open.
 * Pasting a link that differs only in its fragment does not load the page again, so without
 * this the key would stay in the address bar unused; after the reload the start of the page
 * takes it out and uses it like any judge link.
 */
export function reloadOnJudgeFragment(page: JudgeWatchPage): void {
  page.addEventListener('hashchange', () => {
    if (parseJudgeFragment(page.location.hash).kind !== 'none') page.location.reload();
  });
}

/**
 * Takes the judge entry out of the page address and returns the judge wallet it carries.
 *
 * The address bar is cleaned with `history.replaceState`, which rewrites the current history
 * entry instead of adding one, so going back does not bring the key back either. When the
 * address cannot be cleaned, the key is not used: a key that stays visible is not safe to play.
 */
export function takeJudgeLink(page: JudgePage): JudgeLink {
  const fragment = parseJudgeFragment(page.location.hash);
  if (fragment.kind === 'none') return NO_JUDGE_LINK;
  try {
    page.history.replaceState(
      page.history.state,
      '',
      addressWithoutJudge(page.location, fragment.rest),
    );
  } catch {
    return { kind: 'invalid' };
  }
  if (fragment.kind === 'invalid') return { kind: 'invalid' };
  let account: PrivateKeyAccount;
  try {
    account = privateKeyToAccount(fragment.privateKey);
  } catch {
    // Unreachable after the range check. Caught all the same: the error of the curve library
    // can quote the key, and an uncaught error at startup would print it to the console.
    return { kind: 'invalid' };
  }
  return { kind: 'judge', wallet: holdJudgeWallet(account) };
}
