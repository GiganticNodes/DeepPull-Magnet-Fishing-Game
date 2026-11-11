import { MemoryStorage } from '@zama-fhe/sdk';
import type { Hex } from 'viem';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  EMPTY_HANDLE,
  FRESH_HANDLE_RETRY,
  createNodeDecryption,
  gameNetwork,
  nodeRelayerFor,
  type GameNetwork,
} from '../src/node.ts';

interface PublicResult {
  readonly clearValues: Readonly<Record<Hex, unknown>>;
  readonly abiEncodedClearValues: Hex;
  readonly decryptionProof: Hex;
}

/** What the fake Zama SDK received and how it answers. */
const fake = vi.hoisted(() => ({
  configs: [] as unknown[],
  decryptValues: vi.fn<(inputs: readonly unknown[]) => Promise<Readonly<Record<Hex, unknown>>>>(),
  decryptPublicValues: vi.fn<(handles: readonly Hex[]) => Promise<PublicResult>>(),
  terminate: vi.fn<() => void>(),
}));

vi.mock('@zama-fhe/sdk', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  class ZamaSDK {
    readonly decryption = {
      decryptValues: fake.decryptValues,
      decryptPublicValues: fake.decryptPublicValues,
    };
    readonly terminate = fake.terminate;
    constructor(config: unknown) {
      fake.configs.push(config);
    }
  }
  return { ...actual, ZamaSDK };
});

vi.mock('@zama-fhe/sdk/viem', () => ({
  // The parameters reach the fake SDK unchanged, so a test can read them there.
  createConfig: (parameters: unknown) => parameters,
}));

/** The parts of the SDK configuration the tests look at. */
interface SdkParameters {
  readonly chains: readonly { readonly id: number }[];
  readonly relayers: Readonly<Record<number, { readonly type: string } | undefined>>;
  readonly publicClient: { readonly chain?: { readonly id: number }; readonly transport: unknown };
  readonly walletClient: { readonly account?: { readonly address: string } };
  readonly storage: unknown;
}

function lastParameters(): SdkParameters {
  const parameters = fake.configs.at(-1);
  if (parameters === undefined) throw new Error('No Zama SDK was created.');
  return parameters as SdkParameters;
}

const GAME = '0x5FbDB2315678afecb367f032d93F642f64180aa3';
const COINS: Hex = `0x${'1'.repeat(64)}`;
const EARNINGS: Hex = `0x${'2'.repeat(64)}`;

function decryption(network: GameNetwork = gameNetwork('sepolia')) {
  return createNodeDecryption({
    network,
    account: privateKeyToAccount(generatePrivateKey()),
    contract: GAME,
  });
}

/** An error the way the SDK names it. */
function named(name: string): Error {
  return Object.assign(new Error(name), { name });
}

beforeEach(() => {
  vi.useFakeTimers();
  fake.configs.length = 0;
  fake.decryptValues.mockReset();
  fake.decryptPublicValues.mockReset();
  fake.terminate.mockReset();
});

afterEach(() => {
  vi.useRealTimers();
});

describe('relayer of a Node process', () => {
  it('is the Node relayer of the Zama Protocol on Sepolia', () => {
    expect(nodeRelayerFor('sepolia').type).toBe('node');
  });

  it('is the cleartext relayer on the local node', () => {
    expect(nodeRelayerFor('localhost').type).toBe('cleartext');
  });

  it('is the one the SDK gets for the chain of the season', () => {
    decryption(gameNetwork('sepolia'));
    expect(lastParameters().chains.map((chain) => chain.id)).toEqual([11_155_111]);
    expect(lastParameters().relayers[11_155_111]?.type).toBe('node');

    decryption(gameNetwork('localhost'));
    expect(lastParameters().chains.map((chain) => chain.id)).toEqual([31_337]);
    expect(lastParameters().relayers[31_337]?.type).toBe('cleartext');
  });
});

describe('Node decryption setup', () => {
  it('signs permits with the wallet and keeps them in a store of its own', () => {
    const account = privateKeyToAccount(generatePrivateKey());
    createNodeDecryption({ network: gameNetwork('sepolia'), account, contract: GAME });
    const first = lastParameters();
    expect(first.walletClient.account?.address).toBe(account.address);
    expect(first.storage).toBeInstanceOf(MemoryStorage);

    decryption();
    expect(lastParameters().storage).not.toBe(first.storage);
  });

  it('reads the chain through the RPC endpoint of the network', () => {
    decryption(gameNetwork('localhost', 'http://127.0.0.1:8549'));
    const { publicClient } = lastParameters();
    expect(publicClient.chain?.id).toBe(31_337);
    expect(publicClient.transport).toMatchObject({ url: 'http://127.0.0.1:8549' });
  });

  it('releases the SDK on dispose', () => {
    decryption().dispose();
    expect(fake.terminate).toHaveBeenCalledOnce();
  });
});

describe('decryptOwn', () => {
  it('asks again until the coprocessors have computed the handles', async () => {
    fake.decryptValues
      .mockRejectedValueOnce(named('DecryptionFailedError'))
      .mockRejectedValueOnce(named('DecryptionFailedError'))
      .mockResolvedValueOnce({ [COINS]: 50n, [EARNINGS]: 70n });

    const pending = decryption().decryptOwn([COINS, EMPTY_HANDLE, EARNINGS]);
    await vi.runAllTimersAsync();

    await expect(pending).resolves.toEqual([50n, 0n, 70n]);
    expect(fake.decryptValues).toHaveBeenCalledTimes(3);
    expect(fake.decryptValues).toHaveBeenLastCalledWith([
      { encryptedValue: COINS, contractAddress: GAME },
      { encryptedValue: EARNINGS, contractAddress: GAME },
    ]);
  });

  it('reads empty handles as zero without asking the relayer', async () => {
    await expect(decryption().decryptOwn([EMPTY_HANDLE, EMPTY_HANDLE])).resolves.toEqual([0n, 0n]);
    expect(fake.decryptValues).not.toHaveBeenCalled();
  });

  it('gives up at once on a signer problem', async () => {
    fake.decryptValues.mockRejectedValue(named('SignerNotConfiguredError'));

    const assertion = expect(decryption().decryptOwn([COINS])).rejects.toThrow(
      'SignerNotConfiguredError',
    );
    await vi.runAllTimersAsync();

    await assertion;
    expect(fake.decryptValues).toHaveBeenCalledOnce();
  });

  it('gives up after the attempts of the fresh handle policy', async () => {
    fake.decryptValues.mockRejectedValue(named('DecryptionFailedError'));

    const assertion = expect(decryption().decryptOwn([COINS])).rejects.toThrow(
      'DecryptionFailedError',
    );
    await vi.runAllTimersAsync();

    await assertion;
    expect(fake.decryptValues).toHaveBeenCalledTimes(FRESH_HANDLE_RETRY.attempts);
  });
});

describe('provePublicValues', () => {
  it('returns the values in the order of the handles with the KMS proof', async () => {
    fake.decryptPublicValues
      .mockRejectedValueOnce(named('RelayerRequestFailedError'))
      .mockResolvedValueOnce({
        clearValues: { [COINS]: true, [EARNINGS]: 1234n },
        abiEncodedClearValues: '0xabcd',
        decryptionProof: '0xbeef',
      });

    const pending = decryption().provePublicValues([EARNINGS, COINS]);
    await vi.runAllTimersAsync();

    await expect(pending).resolves.toEqual({
      values: [1234n, 1n],
      abiEncodedCleartexts: '0xabcd',
      decryptionProof: '0xbeef',
    });
    expect(fake.decryptPublicValues).toHaveBeenCalledTimes(2);
    expect(fake.decryptPublicValues).toHaveBeenLastCalledWith([EARNINGS, COINS]);
  });
});
