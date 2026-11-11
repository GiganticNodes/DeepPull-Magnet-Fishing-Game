import { createConfig } from '@zama-fhe/react-sdk/wagmi';
import { memoryStorage, type RelayerConfig, type ZamaConfig } from '@zama-fhe/sdk';
import { cleartext } from '@zama-fhe/sdk/cleartext';
import { web } from '@zama-fhe/sdk/web';
import type { Config } from 'wagmi';

import { gameNetwork, type GameNetwork, type NetworkName } from './networks.ts';

/**
 * The relayer of a network: the browser relayer of the Zama Protocol on Sepolia, and the
 * cleartext relayer on the local node, which reads mock plaintexts and encrypts nothing.
 */
export function relayerFor(network: NetworkName): RelayerConfig {
  return gameNetwork(network).encrypted ? web() : cleartext();
}

/**
 * The Zama SDK configuration of the client. It is built on the wagmi config, so the signer of
 * every decryption permit is the player's wallet and never the session key.
 *
 * @param wagmiConfig The wagmi config that holds the wallet connection.
 * @param network The network of the season instance.
 */
export function createGameZamaConfig(wagmiConfig: Config, network: GameNetwork): ZamaConfig {
  return createConfig({
    chains: [network.fheChain],
    wagmiConfig,
    relayers: { [network.fheChain.id]: relayerFor(network.name) },
    // The client keeps nothing the player decrypted outside memory. The SDK stores permits,
    // transport keys, and its decrypt cache in one place, so that place is memory too: a
    // new visit asks for one permit signature.
    storage: memoryStorage,
  });
}
