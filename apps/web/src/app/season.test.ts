import type { SeasonInstance } from '@deeppull/fhe-client';
import { describe, expect, it } from 'vitest';

import { resolveSeason, type SeasonEnvironment } from './season.ts';

const base = {
  game: '0x5FbDB2315678afecb367f032d93F642f64180aa3',
  seasonStart: 1_000,
  seasonEnd: 2_000,
  playerCap: 32,
  deployBlock: 1,
} as const;
const live: SeasonInstance = { ...base, season: 'live', network: 'sepolia', chainId: 11_155_111 };
const showcase: SeasonInstance = { ...live, season: 'showcase' };
const dev: SeasonInstance = { ...base, season: 'dev', network: 'localhost', chainId: 31_337 };

const production: SeasonEnvironment = {
  defaultSeason: undefined,
  sepoliaRpcUrl: undefined,
  development: false,
};
const development: SeasonEnvironment = { ...production, development: true };

describe('resolveSeason', () => {
  it('opens the live season unless another one is asked for', () => {
    expect(resolveSeason([showcase, live], production)?.instance).toBe(live);
    expect(
      resolveSeason([showcase, live], { ...production, defaultSeason: 'showcase' })?.instance,
    ).toBe(showcase);
    expect(resolveSeason([showcase, live], { ...production, defaultSeason: '' })?.instance).toBe(
      live,
    );
  });

  it('opens nothing when the season is not deployed', () => {
    expect(resolveSeason([], production)).toBeUndefined();
    expect(resolveSeason([showcase], production)).toBeUndefined();
  });

  it('never opens a local node in a production build', () => {
    expect(resolveSeason([dev], production)).toBeUndefined();
    expect(resolveSeason([dev], { ...production, defaultSeason: 'dev' })).toBeUndefined();
  });

  it('falls back to the local season in development', () => {
    const season = resolveSeason([dev], development);
    expect(season?.instance).toBe(dev);
    expect(season?.network.name).toBe('localhost');
    expect(season?.network.encrypted).toBe(false);
    // A deployed season of the asked name still wins.
    expect(resolveSeason([dev, live], development)?.instance).toBe(live);
  });

  it('uses the configured RPC endpoint on Sepolia only', () => {
    const environment = { ...development, sepoliaRpcUrl: 'https://rpc.example/v1' };
    expect(resolveSeason([live], environment)?.network.chain.rpcUrls.default.http).toEqual([
      'https://rpc.example/v1',
    ]);
    expect(resolveSeason([dev], environment)?.network.chain.rpcUrls.default.http[0]).not.toBe(
      'https://rpc.example/v1',
    );
  });
});
