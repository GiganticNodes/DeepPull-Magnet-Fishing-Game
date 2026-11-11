import { describe, expect, it } from 'vitest';

import {
  deepPullGameAbi,
  findSeasonInstance,
  gameContract,
  relayerFor,
  seasonInstances,
  seasonPhase,
  type SeasonInstance,
} from '../src/index.ts';

const live: SeasonInstance = {
  season: 'live',
  network: 'sepolia',
  chainId: 11_155_111,
  game: '0x5FbDB2315678afecb367f032d93F642f64180aa3',
  seasonStart: 1_000,
  seasonEnd: 2_000,
  playerCap: 32,
  deployBlock: 1,
};
const dev: SeasonInstance = { ...live, season: 'live', network: 'localhost', chainId: 31_337 };

describe('season instances', () => {
  it('finds an instance by season, and by network when two networks hold the season', () => {
    expect(findSeasonInstance([live], 'live')).toBe(live);
    expect(findSeasonInstance([live, dev], 'live', 'localhost')).toBe(dev);
    expect(findSeasonInstance([live], 'showcase')).toBeUndefined();
    expect(findSeasonInstance([live], 'live', 'localhost')).toBeUndefined();
  });

  it('prefers Sepolia when no network is named', () => {
    expect(findSeasonInstance([dev, live], 'live')).toBe(live);
  });

  it('knows whether a season has started and whether it is over', () => {
    expect(seasonPhase(live, 999)).toBe('upcoming');
    expect(seasonPhase(live, 1_000)).toBe('running');
    expect(seasonPhase(live, 1_999)).toBe('running');
    expect(seasonPhase(live, 2_000)).toBe('ended');
  });

  it('exposes the generated deployments', () => {
    expect(Array.isArray(seasonInstances)).toBe(true);
  });
});

describe('contract bindings', () => {
  it('carries the functions and events of the game', () => {
    const names = new Set<string>(
      deepPullGameAbi.map((entry) => ('name' in entry ? entry.name : '')),
    );
    for (const name of ['register', 'cast', 'sellCargo', 'requestPurchase', 'finalizePurchase']) {
      expect(names.has(name), name).toBe(true);
    }
    expect(names.has('Cast')).toBe(true);
    expect(names.has('NotArrived')).toBe(true);
  });

  it('pairs the address of an instance with the ABI', () => {
    const contract = gameContract(live);
    expect(contract.address).toBe(live.game);
    expect(contract.abi).toBe(deepPullGameAbi);
  });
});

describe('relayers', () => {
  it('picks a relayer for each kind of network', () => {
    expect(relayerFor('sepolia')).toBeTruthy();
    expect(relayerFor('localhost')).toBeTruthy();
    expect(relayerFor('sepolia')).not.toEqual(relayerFor('localhost'));
  });
});
