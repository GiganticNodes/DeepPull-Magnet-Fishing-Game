import {
  hardhat as hardhatFheChain,
  sepolia as sepoliaFheChain,
  type FheChain,
} from '@zama-fhe/sdk/chains';
import type { Chain } from 'viem';
import { hardhat, sepolia } from 'viem/chains';

/**
 * Networks a season instance can live on. `sepolia` is the Zama Protocol testnet with real FHE.
 * `localhost` is a Hardhat node with the cleartext FHEVM stack: a development and test target
 * that encrypts nothing.
 */
export const NETWORK_NAMES = ['sepolia', 'localhost'] as const;

export type NetworkName = (typeof NETWORK_NAMES)[number];

/** Everything the client needs to know about the chain of a season instance. */
export interface GameNetwork {
  readonly name: NetworkName;
  /** The chain as viem and wagmi know it. */
  readonly chain: Chain;
  /** The chain as the Zama SDK knows it: protocol contracts, relayer, and RPC. */
  readonly fheChain: FheChain;
  /** False on the local node, where values are stored in cleartext. */
  readonly encrypted: boolean;
}

const PRESETS = {
  sepolia: { chain: sepolia, fheChain: sepoliaFheChain, encrypted: true },
  localhost: { chain: hardhat, fheChain: hardhatFheChain, encrypted: false },
} as const satisfies Record<NetworkName, Omit<GameNetwork, 'name'>>;

export function isNetworkName(value: string): value is NetworkName {
  return (NETWORK_NAMES as readonly string[]).includes(value);
}

/**
 * The network of a season instance. The protocol addresses and the relayer come from the chain
 * presets of the Zama SDK; only the RPC endpoint can be replaced.
 *
 * @param name The network.
 * @param rpcUrl RPC endpoint for chain reads and for the session key. Default: the public
 * endpoint of the preset.
 */
export function gameNetwork(name: NetworkName, rpcUrl?: string): GameNetwork {
  const preset = PRESETS[name];
  if (rpcUrl === undefined || rpcUrl === '') return { name, ...preset };
  return {
    name,
    encrypted: preset.encrypted,
    chain: { ...preset.chain, rpcUrls: { default: { http: [rpcUrl] } } },
    fheChain: { ...preset.fheChain, network: rpcUrl },
  };
}
