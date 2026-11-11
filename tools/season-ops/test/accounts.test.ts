import { privateKeyToAccount } from 'viem/accounts';
import { describe, expect, it } from 'vitest';

import {
  PRIVATE_KEY_VARIABLE,
  RPC_URL_VARIABLE,
  parsePrivateKey,
  signerFor,
  smokeSessionKey,
} from '../src/accounts.ts';

/** A throwaway key made up for the tests. It never held anything. */
const TEST_KEY = `0x${'5a'.repeat(32)}` as const;

describe('signerFor', () => {
  it('takes the RPC endpoint and the key from the environment on Sepolia', () => {
    const signer = signerFor('sepolia', 0, {
      [RPC_URL_VARIABLE]: ' https://rpc.example/key ',
      [PRIVATE_KEY_VARIABLE]: TEST_KEY.slice(2),
    });
    expect(signer).toEqual({ rpcUrl: 'https://rpc.example/key', privateKey: TEST_KEY });
  });

  it('names a missing variable and the wrapper, never a value', () => {
    expect(() => signerFor('sepolia', 0, { [PRIVATE_KEY_VARIABLE]: TEST_KEY })).toThrow(
      /SEPOLIA_RPC_URL is not set.*reveal:live/,
    );
    expect(() => signerFor('sepolia', 0, { [RPC_URL_VARIABLE]: 'https://rpc.example' })).toThrow(
      /SEASON_OPS_PRIVATE_KEY is not set/,
    );
  });

  it('signs with a Hardhat test account on the local node', () => {
    const signer = signerFor('localhost', 1, {});
    expect(signer.rpcUrl).toBeUndefined();
    // Account 1 of the Hardhat test mnemonic, the local test wallet of the client.
    expect(privateKeyToAccount(signer.privateKey).address).toBe(
      '0x70997970C51812dc3A010C7d01b50e0d17dc79C8',
    );
    expect(signerFor('localhost', 1, { LOCAL_RPC_URL: 'http://127.0.0.1:8551' }).rpcUrl).toBe(
      'http://127.0.0.1:8551',
    );
  });

  it('ignores the Sepolia key on the local node', () => {
    const signer = signerFor('localhost', 2, { [PRIVATE_KEY_VARIABLE]: TEST_KEY });
    expect(signer.privateKey).not.toBe(TEST_KEY);
  });
});

describe('parsePrivateKey', () => {
  it('refuses anything but 32 bytes, without repeating the value', () => {
    for (const raw of ['0x1234', 'not a key', `0x${'0'.repeat(64)}`, `0x${'g'.repeat(64)}`]) {
      let message = '';
      try {
        parsePrivateKey(raw, 'KEY');
      } catch (error) {
        message = error instanceof Error ? error.message : '';
      }
      expect(message).toBe('KEY is not a 32 byte private key.');
    }
  });
});

describe('smokeSessionKey', () => {
  it('is the same for a wallet on every run and differs between wallets', () => {
    const first = smokeSessionKey(TEST_KEY);
    expect(smokeSessionKey(TEST_KEY)).toBe(first);
    expect(smokeSessionKey(`0x${'5b'.repeat(32)}`)).not.toBe(first);
    expect(first).not.toBe(TEST_KEY);
    expect(privateKeyToAccount(first).address).not.toBe(privateKeyToAccount(TEST_KEY).address);
  });
});
