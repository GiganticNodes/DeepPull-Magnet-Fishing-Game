import { createGameZamaConfig, deepPullGameAbi, gameNetwork } from '@deeppull/fhe-client';
import {
  custom,
  decodeFunctionData,
  keccak256,
  numberToHex,
  parseEther,
  parseTransaction,
  recoverTransactionAddress,
  stringToHex,
  verifyMessage,
  verifyTypedData,
  type Hex,
  type TransactionSerialized,
} from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { hardhat } from 'viem/chains';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createConfig, type Config, type Connector } from 'wagmi';
import {
  connect,
  disconnect,
  getConnection,
  reconnect,
  sendTransaction,
  signMessage,
  writeContract,
} from 'wagmi/actions';

import { holdJudgeWallet } from './judge.ts';
import {
  JUDGE_CONNECTOR_TYPE,
  JudgeWalletLeftError,
  judgeConnector,
  judgeProvider,
} from './judge-connector.ts';
import { createWagmiConfig } from './wagmi.ts';

// Account 2 of a Hardhat node: a key printed by every Hardhat install, worthless on any real
// network. It appears in tests only.
const KEY = '0x5de4111afa1a4b94908f83103eb1f1706367c2e68ca870fc3fb9a804cdab365a';
const ADDRESS = '0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC';
const DIGITS = KEY.slice(2);

const GAME = '0x5FbDB2315678afecb367f032d93F642f64180aa3';
const SESSION_KEY = '0x90F79bf6EB2c4f870365E785982E1f101E93b906';
const NONCE = 7;

const BLOCK = {
  number: '0x10',
  hash: `0x${'11'.repeat(32)}`,
  parentHash: `0x${'22'.repeat(32)}`,
  timestamp: '0x6553f100',
  baseFeePerGas: '0x3b9aca00',
  gasLimit: '0x1c9c380',
  gasUsed: '0x0',
  miner: '0x0000000000000000000000000000000000000000',
  transactions: [],
};

interface RpcRequest {
  readonly method: string;
  readonly params?: unknown;
}

/** A season RPC that answers what a local account needs and records what it was sent. */
function fakeNode() {
  const requests: RpcRequest[] = [];
  const sent: TransactionSerialized[] = [];
  const answer = ({ method, params }: RpcRequest): unknown => {
    switch (method) {
      case 'eth_chainId':
        return numberToHex(hardhat.id);
      case 'eth_blockNumber':
        return BLOCK.number;
      case 'eth_getBlockByNumber':
        return BLOCK;
      case 'eth_getTransactionCount':
        return numberToHex(NONCE);
      case 'eth_estimateGas':
        return '0x186a0';
      case 'eth_maxPriorityFeePerGas':
        return '0x3b9aca00';
      case 'eth_gasPrice':
        return '0x77359400';
      case 'eth_sendRawTransaction': {
        const [raw] = params as [TransactionSerialized];
        sent.push(raw);
        return keccak256(raw);
      }
      default:
        throw new Error(`The fake node does not answer ${method}.`);
    }
  };
  const request = (args: RpcRequest): Promise<unknown> => {
    requests.push(args);
    try {
      return Promise.resolve(answer(args));
    } catch (error) {
      return Promise.reject(error instanceof Error ? error : new Error(String(error)));
    }
  };
  return { transport: custom({ request }), requests, sent };
}

/** A wagmi config with the judge connector, as a judge link builds it, on a fake node. */
function judgeSetup() {
  const node = fakeNode();
  const wallet = holdJudgeWallet(privateKeyToAccount(KEY));
  const config = createConfig({
    chains: [hardhat],
    connectors: [judgeConnector({ wallet, transport: node.transport })],
    transports: { [hardhat.id]: node.transport },
    multiInjectedProviderDiscovery: false,
    storage: null,
  });
  const [connector] = config.connectors;
  return { node, wallet, config, connector };
}

/** Everything the season RPC received, as one string. */
function everythingSent(requests: readonly RpcRequest[]): string {
  return JSON.stringify(requests).toLowerCase();
}

/** A permit shaped like the user decryption request of the Zama Protocol. */
const PERMIT = {
  domain: {
    name: 'Decryption',
    version: '1',
    chainId: 100_733_346_448_153,
    verifyingContract: '0xEaaA2FC6BC259dF015Aa7Dc8e59e0B67df622721',
  },
  types: {
    UserDecryptRequestVerification: [
      { name: 'publicKey', type: 'bytes' },
      { name: 'contractAddresses', type: 'address[]' },
      { name: 'startTimestamp', type: 'uint256' },
      { name: 'durationDays', type: 'uint256' },
      { name: 'extraData', type: 'bytes' },
    ],
  },
  primaryType: 'UserDecryptRequestVerification',
  message: {
    publicKey: '0x1234',
    contractAddresses: [GAME],
    startTimestamp: 1_700_000_000n,
    durationDays: 1n,
    extraData: '0x00',
  },
} as const;

async function connected() {
  const setup = judgeSetup();
  await connect(setup.config, { connector: setup.connector });
  return setup;
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('judge connector', () => {
  it('connects by itself on reconnect, as WagmiProvider does on mount', async () => {
    const { config, node } = judgeSetup();
    const connections = await reconnect(config);
    expect(connections.map((connection) => connection.accounts)).toEqual([[ADDRESS]]);
    const connection = getConnection(config);
    expect(connection.address).toBe(ADDRESS);
    expect(connection.chainId).toBe(hardhat.id);
    expect(connection.connector?.type).toBe(JUDGE_CONNECTOR_TYPE);
    expect(node.requests).toEqual([]);
  });

  it('signs messages with the judge key', async () => {
    const { config } = await connected();
    const signature = await signMessage(config, { message: 'Deep Pull' });
    expect(await verifyMessage({ address: ADDRESS, message: 'Deep Pull', signature })).toBe(true);
  });

  it('signs the decryption permit through the signer of the Zama SDK', async () => {
    const { config } = await connected();
    const zama = createGameZamaConfig(config, gameNetwork('localhost'));
    const signer = zama.signer;
    if (signer === undefined) throw new Error('The Zama config has no signer.');
    expect(signer.requireWalletAccount('permit').address).toBe(ADDRESS);

    // The wagmi signer of the SDK turns the uint fields of the message into bigints itself.
    const signature = await signer.signTypedData({
      ...PERMIT,
      message: { ...PERMIT.message, startTimestamp: '1700000000', durationDays: '1' },
    });
    expect(await verifyTypedData({ ...PERMIT, address: ADDRESS, signature })).toBe(true);
  });

  it('signs setSession with the judge key and broadcasts it through the season RPC', async () => {
    const { config, node } = await connected();
    const expiry = 1_700_086_400n;
    const value = parseEther('1');
    await writeContract(config, {
      address: GAME,
      abi: deepPullGameAbi,
      functionName: 'setSession',
      args: [SESSION_KEY, expiry],
      value,
    });

    expect(node.sent).toHaveLength(1);
    const [raw] = node.sent;
    if (raw === undefined) throw new Error('Nothing was broadcast.');
    expect(await recoverTransactionAddress({ serializedTransaction: raw })).toBe(ADDRESS);
    const transaction = parseTransaction(raw);
    expect(transaction.to?.toLowerCase()).toBe(GAME.toLowerCase());
    expect(transaction.value).toBe(value);
    expect(transaction.chainId).toBe(hardhat.id);
    expect(transaction.nonce).toBe(NONCE);
    const call = decodeFunctionData({ abi: deepPullGameAbi, data: transaction.data ?? '0x' });
    expect(call.functionName).toBe('setSession');
    expect(call.args).toEqual([SESSION_KEY, expiry]);
    expect(node.requests.map((request) => request.method)).not.toContain('eth_sendTransaction');
  });

  it('sends a gas top up as a plain transfer signed by the judge key', async () => {
    const { config, node } = await connected();
    await sendTransaction(config, { to: SESSION_KEY, value: parseEther('0.05') });
    const [raw] = node.sent;
    if (raw === undefined) throw new Error('Nothing was broadcast.');
    expect(await recoverTransactionAddress({ serializedTransaction: raw })).toBe(ADDRESS);
    expect(parseTransaction(raw).value).toBe(parseEther('0.05'));
  });

  it('never sends the key to the RPC, a log, or browser storage', async () => {
    localStorage.clear();
    const setItem = vi.spyOn(Storage.prototype, 'setItem');
    const logs = (['log', 'info', 'warn', 'error', 'debug'] as const).map((level) =>
      vi.spyOn(console, level),
    );
    const { config, node } = await connected();
    await signMessage(config, { message: 'Deep Pull' });
    await sendTransaction(config, { to: SESSION_KEY, value: 1n });
    await writeContract(config, {
      address: GAME,
      abi: deepPullGameAbi,
      functionName: 'setSession',
      args: [SESSION_KEY, 1n],
    });

    expect(everythingSent(node.requests)).not.toContain(DIGITS);
    expect(setItem).not.toHaveBeenCalled();
    expect(localStorage.length).toBe(0);
    for (const log of logs) expect(log).not.toHaveBeenCalled();
  });

  it('forgets the key when the judge leaves, and then signs nothing', async () => {
    const { config, connector, wallet, node } = await connected();
    const forgotten = vi.fn();
    wallet.onForget(forgotten);
    await disconnect(config);

    expect(forgotten).toHaveBeenCalledOnce();
    expect(wallet.account()).toBeUndefined();
    expect(getConnection(config).status).toBe('disconnected');
    expect(await connector.isAuthorized()).toBe(false);
    await expect(connect(config, { connector })).rejects.toBeInstanceOf(JudgeWalletLeftError);
    await expect(connector.getClient?.()).rejects.toBeInstanceOf(JudgeWalletLeftError);
    expect(await reconnect(config)).toEqual([]);
    expect(node.sent).toEqual([]);
  });

  it('hands out one provider, so wagmi recognizes it on reconnect', async () => {
    const { connector } = judgeSetup();
    expect(await connector.getProvider()).toBe(await connector.getProvider());
  });

  it('only switches to the chain of the season', async () => {
    const { connector } = judgeSetup();
    await expect(connector.switchChain?.({ chainId: hardhat.id })).resolves.toMatchObject({
      id: hardhat.id,
    });
    await expect(connector.switchChain?.({ chainId: 1 })).rejects.toMatchObject({ code: 4902 });
  });
});

describe('judge provider', () => {
  function providerSetup() {
    const node = fakeNode();
    const wallet = holdJudgeWallet(privateKeyToAccount(KEY));
    return { node, wallet, provider: judgeProvider(wallet, hardhat, node.transport) };
  }

  it('names the judge account and the season chain', async () => {
    const { provider, node } = providerSetup();
    expect(await provider.request({ method: 'eth_accounts' })).toEqual([ADDRESS]);
    expect(await provider.request({ method: 'eth_requestAccounts' })).toEqual([ADDRESS]);
    expect(await provider.request({ method: 'eth_chainId' })).toBe(numberToHex(hardhat.id));
    expect(node.requests).toEqual([]);
  });

  it('signs a personal message and EIP-712 typed data with the judge key', async () => {
    const { provider } = providerSetup();
    const message = await provider.request({
      method: 'personal_sign',
      params: [stringToHex('Deep Pull'), ADDRESS],
    });
    expect(
      await verifyMessage({ address: ADDRESS, message: 'Deep Pull', signature: message as Hex }),
    ).toBe(true);

    const json = JSON.stringify(PERMIT, (_key, value: unknown) =>
      typeof value === 'bigint' ? value.toString() : value,
    );
    const typed = await provider.request({
      method: 'eth_signTypedData_v4',
      params: [ADDRESS, json],
    });
    expect(await verifyTypedData({ ...PERMIT, address: ADDRESS, signature: typed as Hex })).toBe(
      true,
    );
  });

  it('signs for the judge address only', async () => {
    const { provider } = providerSetup();
    await expect(
      provider.request({ method: 'personal_sign', params: [stringToHex('x'), SESSION_KEY] }),
    ).rejects.toMatchObject({ code: 4100 });
  });

  it('signs a transaction locally and broadcasts it raw', async () => {
    const { provider, node } = providerSetup();
    const hash = await provider.request({
      method: 'eth_sendTransaction',
      params: [{ from: ADDRESS, to: SESSION_KEY, value: numberToHex(parseEther('0.05')) }],
    });
    const [raw] = node.sent;
    if (raw === undefined) throw new Error('Nothing was broadcast.');
    expect(hash).toBe(keccak256(raw));
    expect(await recoverTransactionAddress({ serializedTransaction: raw })).toBe(ADDRESS);
    expect(parseTransaction(raw).to?.toLowerCase()).toBe(SESSION_KEY.toLowerCase());
    await expect(
      provider.request({
        method: 'eth_sendTransaction',
        params: [{ from: ADDRESS, to: SESSION_KEY, chainId: '0x1' }],
      }),
    ).rejects.toMatchObject({ code: -32602 });
  });

  it('passes chain reads to the RPC and refuses other wallet methods', async () => {
    const { provider, node } = providerSetup();
    expect(await provider.request({ method: 'eth_blockNumber' })).toBe(BLOCK.number);
    expect(node.requests.map((request) => request.method)).toEqual(['eth_blockNumber']);
    for (const method of [
      'eth_sign',
      'eth_signTransaction',
      'eth_coinbase',
      'wallet_addEthereumChain',
    ]) {
      await expect(provider.request({ method, params: [] })).rejects.toMatchObject({ code: 4200 });
    }
    expect(node.requests).toHaveLength(1);
  });

  it('switches only to the season chain', async () => {
    const { provider } = providerSetup();
    expect(
      await provider.request({
        method: 'wallet_switchEthereumChain',
        params: [{ chainId: numberToHex(hardhat.id) }],
      }),
    ).toBeNull();
    await expect(
      provider.request({ method: 'wallet_switchEthereumChain', params: [{ chainId: '0x1' }] }),
    ).rejects.toMatchObject({ code: 4902 });
  });

  it('answers no account once the judge left', async () => {
    const { provider, wallet } = providerSetup();
    wallet.forget();
    expect(await provider.request({ method: 'eth_accounts' })).toEqual([]);
    await expect(provider.request({ method: 'eth_requestAccounts' })).rejects.toMatchObject({
      code: 4100,
    });
    await expect(
      provider.request({ method: 'personal_sign', params: [stringToHex('x'), ADDRESS] }),
    ).rejects.toMatchObject({ code: 4100 });
  });
});

describe('createWagmiConfig with a judge wallet', () => {
  function connectorTypes(config: Config): string[] {
    return config.connectors.map((connector: Connector) => connector.type);
  }

  it('offers the judge wallet only and keeps nothing in browser storage', () => {
    const wallet = holdJudgeWallet(privateKeyToAccount(KEY));
    const config = createWagmiConfig(gameNetwork('localhost'), wallet);
    expect(connectorTypes(config)).toEqual([JUDGE_CONNECTOR_TYPE]);
    expect(config.storage).toBeNull();
  });

  it('leaves the wallets of a normal visit as they were', () => {
    const config = createWagmiConfig(gameNetwork('localhost'));
    expect(connectorTypes(config)).toEqual(expect.arrayContaining(['mock', 'injected']));
    expect(connectorTypes(config)).not.toContain(JUDGE_CONNECTOR_TYPE);
    expect(config.storage).not.toBeNull();
  });
});
