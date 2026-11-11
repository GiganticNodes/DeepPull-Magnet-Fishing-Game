import { describe, expect, it } from 'vitest';

import { NETWORK_NAMES, gameNetwork, isNetworkName } from '../src/index.ts';

describe('game networks', () => {
  it('describes Sepolia with real FHE and the testnet relayer of the SDK preset', () => {
    const network = gameNetwork('sepolia');
    expect(network.chain.id).toBe(11_155_111);
    expect(network.fheChain.id).toBe(network.chain.id);
    expect(network.fheChain.relayerUrl).toBe('https://relayer.testnet.zama.org');
    expect(network.fheChain.executorAddress).toBeUndefined();
    expect(network.encrypted).toBe(true);
  });

  it('describes the local node as a cleartext chain', () => {
    const network = gameNetwork('localhost');
    expect(network.chain.id).toBe(31_337);
    expect(network.fheChain.id).toBe(network.chain.id);
    // The cleartext relayer reads mock plaintexts through the executor contract.
    expect(network.fheChain.executorAddress).toMatch(/^0x[0-9a-fA-F]{40}$/);
    expect(network.encrypted).toBe(false);
  });

  it('replaces the RPC endpoint and nothing else', () => {
    const preset = gameNetwork('sepolia');
    const custom = gameNetwork('sepolia', 'https://rpc.example/v1');
    expect(custom.chain.rpcUrls.default.http).toEqual(['https://rpc.example/v1']);
    expect(custom.fheChain.network).toBe('https://rpc.example/v1');
    expect(custom.fheChain.aclContractAddress).toBe(preset.fheChain.aclContractAddress);
    expect(custom.fheChain.relayerUrl).toBe(preset.fheChain.relayerUrl);
    expect(gameNetwork('sepolia', '')).toEqual(preset);
  });

  it('knows its network names', () => {
    expect(NETWORK_NAMES).toEqual(['sepolia', 'localhost']);
    expect(isNetworkName('localhost')).toBe(true);
    expect(isNetworkName('mainnet')).toBe(false);
  });
});
