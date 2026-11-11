import { describe, expect, it } from 'vitest';

import { fastForwardRefusal, sleep, type NodeIdentity } from '../src/clock.ts';

const LOCAL: NodeIdentity = {
  network: 'localhost',
  rpcUrl: 'http://127.0.0.1:8552',
  chainId: 31_337,
  clientVersion: 'HardhatNetwork/3.21.2/@nomicfoundation/edr/0.12.0',
};

describe('fastForwardRefusal', () => {
  it('lets a local Hardhat node be fast forwarded', () => {
    expect(fastForwardRefusal(LOCAL)).toBeUndefined();
    expect(fastForwardRefusal({ ...LOCAL, rpcUrl: 'http://localhost:8545' })).toBeUndefined();
  });

  it('refuses Sepolia on every count', () => {
    const sepolia: NodeIdentity = {
      network: 'sepolia',
      rpcUrl: 'https://sepolia.example',
      chainId: 11_155_111,
      clientVersion: 'Geth/v1.15.0',
    };
    expect(fastForwardRefusal(sepolia)).toBe('the network is sepolia, not localhost');
    expect(fastForwardRefusal({ ...LOCAL, chainId: 11_155_111 })).toBe(
      'the chain id is 11155111, not 31337',
    );
    expect(fastForwardRefusal({ ...LOCAL, rpcUrl: 'https://sepolia.example' })).toBe(
      'the node does not run on this machine',
    );
    expect(fastForwardRefusal({ ...LOCAL, clientVersion: 'Geth/v1.15.0' })).toBe(
      'the node does not report itself as Hardhat',
    );
  });
});

describe('sleep', () => {
  it('ends early when the run is stopped', async () => {
    const controller = new AbortController();
    const pause = sleep(60_000, controller.signal);
    controller.abort(new Error('Stopped.'));
    await expect(pause).rejects.toThrow('Stopped.');
  });

  it('refuses to start once the run is stopped', async () => {
    const controller = new AbortController();
    controller.abort(new Error('Stopped.'));
    await expect(sleep(1, controller.signal)).rejects.toThrow('Stopped.');
  });

  it('resolves after the pause', async () => {
    await expect(sleep(1, new AbortController().signal)).resolves.toBeUndefined();
  });
});
