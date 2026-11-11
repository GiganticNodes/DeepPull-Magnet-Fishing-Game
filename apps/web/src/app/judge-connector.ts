import {
  createWalletClient,
  getAddress,
  hexToBigInt,
  hexToNumber,
  InvalidParamsRpcError,
  isAddress,
  isAddressEqual,
  isHex,
  numberToHex,
  SwitchChainError,
  UnauthorizedProviderError,
  UnsupportedProviderMethodError,
  type Address,
  type Chain,
  type Hex,
  type Transport,
  type TypedDataDefinition,
  type WalletClient,
} from 'viem';
import type { PrivateKeyAccount } from 'viem/accounts';
import { ChainNotConfiguredError, createConnector } from 'wagmi';

import type { JudgeWallet } from './judge.ts';

/**
 * The wagmi connector of a judge link. It plays the wallet role over the judge account that the
 * page holds in memory: it connects without a popup, signs messages and typed data (the
 * decryption permit) with the local key, and sends transactions (`register`, `setSession`, a
 * gas top up) by signing them locally and broadcasting them through the RPC of the season.
 *
 * wagmi asks the connector for its client first (`getClient`), so every wagmi action signs
 * through viem's local account path. The EIP-1193 provider answers the same requests for code
 * that talks to a provider directly; it forwards plain chain reads to the RPC and refuses any
 * other wallet method. Disconnecting forgets the key.
 */

/** The `type` and `id` of the judge connector. */
export const JUDGE_CONNECTOR_TYPE = 'deepPullJudge';

/** Thrown when the judge wallet is asked to act after it was left. */
export class JudgeWalletLeftError extends Error {
  override readonly name = 'JudgeWalletLeftError';

  constructor() {
    super('The judge wallet was left. Open the judge link again to play it.');
  }
}

/** One EIP-1193 request. */
export interface JudgeRequest {
  readonly method: string;
  readonly params?: unknown;
}

/** The EIP-1193 provider of the judge wallet. */
export interface JudgeProvider {
  request(args: JudgeRequest): Promise<unknown>;
}

export interface JudgeConnectorParameters {
  readonly wallet: JudgeWallet;
  /** The RPC of the season. Signed transactions are broadcast through it. */
  readonly transport: Transport;
}

/** True for the connector of a judge link. */
export function isJudgeConnector(connector: { readonly type: string }): boolean {
  return connector.type === JUDGE_CONNECTOR_TYPE;
}

/** The account of the wallet, or the error of a wallet that was left. */
function heldAccount(wallet: JudgeWallet): PrivateKeyAccount {
  const account = wallet.account();
  if (account === undefined) throw new JudgeWalletLeftError();
  return account;
}

/** A viem wallet client that signs with the judge key and sends through the season RPC. */
function walletClientOf(
  wallet: JudgeWallet,
  chain: Chain,
  transport: Transport,
): WalletClient<Transport, Chain, PrivateKeyAccount> {
  return createWalletClient({ account: heldAccount(wallet), chain, transport });
}

function invalidParams(reason: string): InvalidParamsRpcError {
  return new InvalidParamsRpcError(new Error(reason));
}

/** The positional parameters of a request. */
function listOf(params: unknown): readonly unknown[] {
  return Array.isArray(params) ? params : [];
}

function hexOf(value: unknown, field: string): Hex {
  if (typeof value === 'string' && isHex(value)) return value;
  throw invalidParams(`${field} is not hex.`);
}

/** The judge account, when `address` names it. Signing for any other address is refused. */
function signerFor(wallet: JudgeWallet, address: unknown): PrivateKeyAccount {
  const account = wallet.account();
  if (account === undefined) throw new UnauthorizedProviderError(new JudgeWalletLeftError());
  if (
    typeof address !== 'string' ||
    !isAddress(address) ||
    !isAddressEqual(address, account.address)
  ) {
    throw new UnauthorizedProviderError(new Error('Only the judge wallet signs here.'));
  }
  return account;
}

/** A quantity field of an `eth_sendTransaction` request, when it is set. */
function quantityOf(request: Readonly<Record<string, unknown>>, field: string): bigint | undefined {
  const value = request[field];
  return value === undefined || value === null ? undefined : hexToBigInt(hexOf(value, field));
}

/** Signs an `eth_sendTransaction` request locally and broadcasts it. */
async function sendTransaction(
  wallet: JudgeWallet,
  chain: Chain,
  transport: Transport,
  value: unknown,
): Promise<Hex> {
  if (typeof value !== 'object' || value === null) throw invalidParams('No transaction.');
  const request = value as Readonly<Record<string, unknown>>;
  if (request.from !== undefined) signerFor(wallet, request.from);
  const chainId = quantityOf(request, 'chainId');
  if (chainId !== undefined && chainId !== BigInt(chain.id)) {
    throw invalidParams('The transaction is for another chain.');
  }
  const to = request.to;
  if (to !== undefined && to !== null && (typeof to !== 'string' || !isAddress(to))) {
    throw invalidParams('to is not an address.');
  }
  const data = request.data ?? request.input;
  const nonce = quantityOf(request, 'nonce');
  const base = {
    to: typeof to === 'string' ? to : undefined,
    data: data === undefined || data === null ? undefined : hexOf(data, 'data'),
    value: quantityOf(request, 'value'),
    gas: quantityOf(request, 'gas'),
    nonce: nonce === undefined ? undefined : Number(nonce),
  };
  const client = walletClientOf(wallet, chain, transport);
  const gasPrice = quantityOf(request, 'gasPrice');
  return gasPrice === undefined
    ? client.sendTransaction({
        ...base,
        maxFeePerGas: quantityOf(request, 'maxFeePerGas'),
        maxPriorityFeePerGas: quantityOf(request, 'maxPriorityFeePerGas'),
      })
    : client.sendTransaction({ ...base, gasPrice });
}

/** Chain reads the provider passes on to the RPC. Nothing that signs or names accounts. */
function isChainRead(method: string): boolean {
  return (
    method === 'net_version' ||
    (method.startsWith('eth_') &&
      !method.startsWith('eth_sign') &&
      method !== 'eth_sendTransaction' &&
      method !== 'eth_accounts' &&
      method !== 'eth_requestAccounts' &&
      method !== 'eth_coinbase')
  );
}

/** The EIP-1193 provider of the judge wallet. */
export function judgeProvider(
  wallet: JudgeWallet,
  chain: Chain,
  transport: Transport,
): JudgeProvider {
  const node = transport({ chain, retryCount: 0 });
  return {
    async request({ method, params }) {
      const args = listOf(params);
      switch (method) {
        case 'eth_chainId':
          return numberToHex(chain.id);
        case 'eth_accounts':
          return wallet.account() === undefined ? [] : [wallet.address];
        case 'eth_requestAccounts':
          if (wallet.account() === undefined) {
            throw new UnauthorizedProviderError(new JudgeWalletLeftError());
          }
          return [wallet.address];
        case 'personal_sign': {
          const account = signerFor(wallet, args[1]);
          return account.signMessage({ message: { raw: hexOf(args[0], 'message') } });
        }
        case 'eth_signTypedData_v4': {
          const account = signerFor(wallet, args[0]);
          const typedData: unknown = typeof args[1] === 'string' ? JSON.parse(args[1]) : args[1];
          if (typeof typedData !== 'object' || typedData === null) {
            throw invalidParams('No typed data.');
          }
          return account.signTypedData(typedData as TypedDataDefinition);
        }
        case 'eth_sendTransaction':
          return sendTransaction(wallet, chain, transport, args[0]);
        case 'wallet_switchEthereumChain': {
          const target = args[0];
          const chainId =
            typeof target === 'object' && target !== null && 'chainId' in target
              ? hexToNumber(hexOf(target.chainId, 'chainId'))
              : undefined;
          if (chainId !== chain.id) throw new SwitchChainError(new ChainNotConfiguredError());
          return null;
        }
        default:
          if (isChainRead(method)) return node.request({ method, params });
          throw new UnsupportedProviderMethodError(new Error(`${method} is not supported.`));
      }
    },
  };
}

/**
 * Creates the connector of a judge wallet. The wagmi config of a judge link holds this one
 * connector, so the judge wallet is the only wallet of the tab.
 */
export function judgeConnector({ wallet, transport }: JudgeConnectorParameters) {
  return createConnector<JudgeProvider>((config) => {
    const [chain] = config.chains;
    const provider = judgeProvider(wallet, chain, transport);
    const accounts = (): readonly Address[] => {
      heldAccount(wallet);
      return [wallet.address];
    };
    return {
      id: JUDGE_CONNECTOR_TYPE,
      name: 'Judge wallet',
      type: JUDGE_CONNECTOR_TYPE,
      connect({ chainId, withCapabilities } = {}) {
        return Promise.resolve().then(() => {
          if (chainId !== undefined && chainId !== chain.id) {
            throw new SwitchChainError(new ChainNotConfiguredError());
          }
          const addresses = accounts();
          const connected = withCapabilities
            ? addresses.map((address) => ({ address, capabilities: {} }))
            : addresses;
          return { accounts: connected as never, chainId: chain.id };
        });
      },
      disconnect() {
        wallet.forget();
        return Promise.resolve();
      },
      getAccounts() {
        return Promise.resolve().then(accounts);
      },
      getChainId() {
        return Promise.resolve(chain.id);
      },
      getProvider() {
        return Promise.resolve(provider);
      },
      getClient({ chainId } = {}) {
        return Promise.resolve().then(() => {
          if (chainId !== undefined && chainId !== chain.id) throw new ChainNotConfiguredError();
          return walletClientOf(wallet, chain, transport);
        });
      },
      isAuthorized() {
        return Promise.resolve(wallet.account() !== undefined);
      },
      switchChain({ chainId }) {
        return chainId === chain.id
          ? Promise.resolve(chain)
          : Promise.reject(new SwitchChainError(new ChainNotConfiguredError()));
      },
      onAccountsChanged(changed) {
        if (changed.length === 0) this.onDisconnect();
        else config.emitter.emit('change', { accounts: changed.map((x) => getAddress(x)) });
      },
      onChainChanged(chainId) {
        config.emitter.emit('change', { chainId: Number(chainId) });
      },
      onDisconnect() {
        wallet.forget();
        config.emitter.emit('disconnect');
      },
    };
  });
}
