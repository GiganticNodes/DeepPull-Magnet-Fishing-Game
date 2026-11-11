import type { SeasonInstance } from '@deeppull/fhe-client';
import { describe, expect, it } from 'vitest';

import { resolveSeason, seasonChoices, seasonHref, type SeasonEnvironment } from './season.ts';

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
  requestedSeason: undefined,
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

  it('opens the season the page URL asks for before the one of the build', () => {
    const asked = { ...production, defaultSeason: 'showcase', requestedSeason: 'live' };
    expect(resolveSeason([showcase, live], asked)?.instance).toBe(live);
    expect(
      resolveSeason([showcase, live], { ...production, requestedSeason: 'showcase' })?.instance,
    ).toBe(showcase);
  });

  it('ignores a season in the URL that is not deployed or not allowed', () => {
    expect(
      resolveSeason([showcase, live], { ...production, requestedSeason: 'nope' })?.instance,
    ).toBe(live);
    expect(resolveSeason([showcase, live], { ...production, requestedSeason: '' })?.instance).toBe(
      live,
    );
    expect(resolveSeason([dev, live], { ...production, requestedSeason: 'dev' })?.instance).toBe(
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

describe('seasonChoices', () => {
  it('offers every season of the network of the open one', () => {
    expect(seasonChoices([live, showcase], production)).toEqual([live, showcase]);
    expect(seasonChoices([live, showcase], { ...production, requestedSeason: 'showcase' })).toEqual(
      [live, showcase],
    );
  });

  it('offers one season when only one is deployed for the network', () => {
    expect(seasonChoices([live], production)).toEqual([live]);
    expect(seasonChoices([dev, live], development)).toEqual([live]);
    expect(seasonChoices([], production)).toEqual([]);
  });

  it('leaves out a season whose name opens another network', () => {
    const localLive: SeasonInstance = { ...dev, season: 'live' };
    const localShowcase: SeasonInstance = { ...dev, season: 'showcase' };
    const environment = { ...development, requestedSeason: 'showcase' };
    expect(resolveSeason([live, localLive, localShowcase], environment)?.instance).toBe(
      localShowcase,
    );
    expect(seasonChoices([live, localLive, localShowcase], environment)).toEqual([localShowcase]);
  });
});

describe('seasonHref', () => {
  it('sets the season parameter and keeps the rest of the URL', () => {
    expect(seasonHref('https://deeppull.example/play?lang=en#judge', 'showcase')).toBe(
      'https://deeppull.example/play?lang=en&season=showcase#judge',
    );
    expect(seasonHref('https://deeppull.example/?season=live', 'showcase')).toBe(
      'https://deeppull.example/?season=showcase',
    );
  });
});
