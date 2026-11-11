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

/**
 * The local node runs the cleartext stack that `@fhevm/hardhat-plugin-v3` 0.13.1 installs. Its
 * gateway chain id and its EIP-712 verifying contracts are not the ones of the SDK's `hardhat`
 * preset, and its KMS verifier refuses a permit signed for another domain. The values are the
 * constants `GATEWAY_CHAIN_ID`, `DECRYPTION_ADDRESS`, and `INPUT_VERIFICATION_ADDRESS` of
 * `LocalHostBootstrap.sol` in `@fhevm/host-contracts-cleartext` 0.13.1. Check them when the
 * plugin is upgraded.
 */
export const LOCAL_STACK_DOMAIN = {
  gatewayChainId: 100_733_346_448_153,
  verifyingContractAddressDecryption: '0xEaaA2FC6BC259dF015Aa7Dc8e59e0B67df622721',
  verifyingContractAddressInputVerification: '0x6189F6c0c3E40B4a3c72ec86262295D78d845297',
} as const;

const PRESETS = {
  sepolia: { chain: sepolia, fheChain: sepoliaFheChain, encrypted: true },
  localhost: {
    chain: hardhat,
    fheChain: { ...hardhatFheChain, ...LOCAL_STACK_DOMAIN },
    encrypted: false,
  },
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
