import { getAddress } from 'viem';
import { describe, expect, it } from 'vitest';

import { LOCAL_TEST_WALLET } from './config.ts';
import {
  LOCAL_TEST_ACCOUNTS,
  TEST_ACCOUNT_KEY,
  accountIndexOf,
  localTestAccount,
} from './local-test-account.ts';

function memory(initial: Record<string, string> = {}) {
  const values = new Map(Object.entries(initial));
  return {
    values,
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => {
      values.set(key, value);
    },
  };
}

describe('localTestAccount', () => {
  it('plays account 1 without a choice', () => {
    expect(localTestAccount('', memory(), true)).toEqual({ index: 1, address: LOCAL_TEST_WALLET });
  });

  it('takes the page choice and remembers it', () => {
    const storage = memory();
    expect(localTestAccount('?testAccount=3', storage, true).index).toBe(3);
    expect(storage.values.get(TEST_ACCOUNT_KEY)).toBe('3');
    expect(localTestAccount('', storage, true).address).toBe(LOCAL_TEST_ACCOUNTS[3]);
  });

  it('ignores anything but 1 to 9', () => {
    for (const bad of ['0', '10', '-1', 'two', '2.5', '']) {
      expect(accountIndexOf(bad)).toBeUndefined();
      expect(localTestAccount(`?testAccount=${bad}`, memory(), true).index).toBe(1);
    }
  });

  it('never reads a choice in a production build', () => {
    const storage = memory({ [TEST_ACCOUNT_KEY]: '4' });
    expect(localTestAccount('?testAccount=2', storage, false).address).toBe(LOCAL_TEST_WALLET);
    expect(storage.values.get(TEST_ACCOUNT_KEY)).toBe('4');
  });

  it('keeps the page choice when storage is refused', () => {
    const refusing = {
      getItem: () => {
        throw new Error('denied');
      },
      setItem: () => {
        throw new Error('denied');
      },
    };
    expect(localTestAccount('?testAccount=5', refusing, true).index).toBe(5);
  });

  it('lists checksummed, distinct Hardhat accounts and never account 0', () => {
    const addresses = Object.values(LOCAL_TEST_ACCOUNTS);
    for (const address of addresses) expect(getAddress(address)).toBe(address);
    expect(new Set(addresses).size).toBe(9);
    expect(addresses).not.toContain('0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266');
  });
});
