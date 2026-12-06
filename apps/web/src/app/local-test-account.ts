import type { Address } from 'viem';

import { LOCAL_TEST_WALLET } from './config.ts';

/**
 * Which Hardhat account the local test wallet plays (local node, development builds only).
 *
 * Every browser used to play Hardhat account 1, so two browsers at once (the developer's tab and
 * a scripted check, or two scripted checks) kept renewing the one wallet's session key and
 * logged each other out. A browser can now pick another account of the node: the page's
 * `?testAccount=N` (1 to 9) chooses it and the browser profile remembers it in local storage, so
 * a reload or a later visit keeps it. Without either the wallet stays account 1, the developer's
 * default. Accounts 1 to 9 are the well-known unlocked accounts of a Hardhat node (account 0
 * deploys the season and is never offered); they are public knowledge and worthless on any real
 * network. A production build or a Sepolia season always plays `LOCAL_TEST_WALLET` and reads
 * neither the page address nor the storage.
 */

/** The page parameter that picks the account. */
export const TEST_ACCOUNT_PARAM = 'testAccount';

/** The local storage key that remembers it. */
export const TEST_ACCOUNT_KEY = 'deeppull.localTestAccount';

/** Account 1, the developer's default. */
const DEFAULT_ACCOUNT = LOCAL_TEST_WALLET as Address;

/** Hardhat's default accounts 1 to 9, by index. */
export const LOCAL_TEST_ACCOUNTS: Readonly<Record<number, Address>> = {
  1: DEFAULT_ACCOUNT,
  2: '0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC',
  3: '0x90F79bf6EB2c4f870365E785982E1f101E93b906',
  4: '0x15d34AAf54267DB7D7c367839AAf71A00a2C6A65',
  5: '0x9965507D1a55bcC2695C58ba16FB37d819B0A4dc',
  6: '0x976EA74026E726554dB657fA54763abd0C3a0aa9',
  7: '0x14dC79964da2C08b23698B3D3cc7Ca32193d9955',
  8: '0x23618e81E3f5cdF7f54C3d65f7FBc0aBf5B21E8f',
  9: '0xa0Ee7A142d267C1f36714E4a8F75612F20a79720',
};

/** The account index a text names, or undefined for anything but 1 to 9. */
export function accountIndexOf(text: string | null | undefined): number | undefined {
  if (text === null || text === undefined || !/^[1-9]$/.test(text.trim())) return undefined;
  return Number(text.trim());
}

interface AccountStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

/**
 * The account the local test wallet plays: the page's choice (remembered), else the remembered
 * one, else account 1. `development` false always gives account 1.
 */
export function localTestAccount(
  search: string,
  storage: AccountStorage | undefined,
  development: boolean,
): { readonly index: number; readonly address: Address } {
  const fallback = { index: 1, address: DEFAULT_ACCOUNT };
  if (!development) return fallback;
  const asked = accountIndexOf(new URLSearchParams(search).get(TEST_ACCOUNT_PARAM));
  let remembered: string | null = null;
  try {
    if (asked !== undefined) storage?.setItem(TEST_ACCOUNT_KEY, String(asked));
    remembered = storage?.getItem(TEST_ACCOUNT_KEY) ?? null;
  } catch {
    // Storage can be refused (private mode, blocked cookies): the page's choice still holds.
  }
  const index = asked ?? accountIndexOf(remembered) ?? 1;
  return { index, address: LOCAL_TEST_ACCOUNTS[index] ?? DEFAULT_ACCOUNT };
}

/** The account of this browser, read from the page and its storage. */
export function browserTestAccount(): { readonly index: number; readonly address: Address } {
  let storage: AccountStorage | undefined;
  try {
    storage = typeof window === 'undefined' ? undefined : window.localStorage;
  } catch {
    // Reading `localStorage` throws when the browser blocks site data: account 1 or the page's.
    storage = undefined;
  }
  const search = typeof window === 'undefined' ? '' : window.location.search;
  return localTestAccount(search, storage, import.meta.env.DEV);
}
