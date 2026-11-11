import { MemoryStorage, ZamaSDK, type RelayerConfig } from '@zama-fhe/sdk';
import { cleartext } from '@zama-fhe/sdk/cleartext';
import { node } from '@zama-fhe/sdk/node';
import { createConfig } from '@zama-fhe/sdk/viem';
import {
  createPublicClient,
  createWalletClient,
  http,
  type Address,
  type LocalAccount,
} from 'viem';

import {
  decryptOwnValues,
  provePublicHandles,
  type HandleDecryption,
} from './handle-decryption.ts';
import { gameNetwork, type GameNetwork, type NetworkName } from './networks.ts';

/**
 * The entry of `@deeppull/fhe-client` for Node scripts (`@deeppull/fhe-client/node`): the season
 * scripts, the Sepolia smoke test, and the demo bot. It loads neither React nor wagmi, so a
 * script runs it without a DOM. Besides the decryption it carries the parts of the package that
 * need no browser: networks, season instances, the contract ABI, the handle helpers, the season
 * reveal planner, and the transaction helpers.
 */

export type { SeasonDeployment } from './codegen/emit.ts';
export * from './clear-values.ts';
export * from './contract.ts';
export type { HandleDecryption, PublicValuesProof } from './handle-decryption.ts';
export * from './networks.ts';
export * from './retry.ts';
export * from './season-reveal.ts';
export * from './seasons.ts';
export * from './script-safety.ts';
export * from './transactions.ts';

/**
 * The relayer of a network for a Node process: the Node relayer of the Zama Protocol on Sepolia,
 * and the cleartext relayer on the local node, which reads mock plaintexts and encrypts nothing.
 */
export function nodeRelayerFor(network: NetworkName): RelayerConfig {
  return gameNetwork(network).encrypted ? node() : cleartext();
}

/** What a Node decryption works with. */
export interface NodeDecryptionOptions {
  /** The network of the season instance, with the RPC endpoint the script uses. */
  readonly network: GameNetwork;
  /**
   * The wallet whose values `decryptOwn` reads. It signs the decryption permit, so it is the
   * player's wallet and never a session key, which holds no decryption rights.
   */
  readonly account: LocalAccount;
  /** The game contract the handles belong to. */
  readonly contract: Address;
}

/** Decryption on demand for one wallet and one contract, outside the browser. */
export interface NodeDecryption extends HandleDecryption {
  /** Releases the resources of the Zama SDK. Call it once the script is done with the wallet. */
  readonly dispose: () => void;
}

/**
 * Decryption for a Node script. It behaves like `useGameDecryption` of the browser: `decryptOwn`
 * resolves to the integers in the order of the handles, `provePublicValues` to the clear values
 * with their KMS proof, and both ask again while a fresh handle is still being computed.
 *
 * The permit and the transport key pair stay in memory and are gone when the process ends, as in
 * the browser: decrypted values are never written anywhere by this module.
 *
 * @param options The network, the wallet, and the game contract.
 */
export function createNodeDecryption({
  network,
  account,
  contract,
}: NodeDecryptionOptions): NodeDecryption {
  // Without a URL, the transport uses the RPC endpoint of the chain, which `gameNetwork` sets.
  const publicClient = createPublicClient({ chain: network.chain, transport: http() });
  const walletClient = createWalletClient({ account, chain: network.chain, transport: http() });
  const sdk = new ZamaSDK(
    createConfig({
      chains: [network.fheChain],
      publicClient,
      walletClient,
      relayers: { [network.fheChain.id]: nodeRelayerFor(network.name) },
      // One store per decryption: two wallets in one process never share a permit store.
      storage: new MemoryStorage(),
    }),
  );
  return {
    decryptOwn: (handles) =>
      decryptOwnValues((inputs) => sdk.decryption.decryptValues(inputs), contract, handles),
    provePublicValues: (handles) =>
      provePublicHandles((encrypted) => sdk.decryption.decryptPublicValues(encrypted), handles),
    dispose: () => {
      sdk.terminate();
    },
  };
}
