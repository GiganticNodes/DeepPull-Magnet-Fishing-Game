import {
  findSeasonInstance,
  gameNetwork,
  seasonInstances,
  type GameNetwork,
  type SeasonInstance,
} from '@deeppull/fhe-client';

/** The season instance the client plays, with the network it lives on. */
export interface OpenSeason {
  readonly instance: SeasonInstance;
  readonly network: GameNetwork;
}

/** What the page, the build, and the environment say about the season to open. */
export interface SeasonEnvironment {
  /**
   * The `season` parameter of the page URL: the choice of the season selector on the landing
   * screen. A season name is public, so it may travel in the URL.
   */
  readonly requestedSeason: string | undefined;
  /** `VITE_DEFAULT_SEASON`: `live` when it is not set. */
  readonly defaultSeason: string | undefined;
  /** `VITE_SEPOLIA_RPC_URL`: the public endpoint of the SDK preset when it is not set. */
  readonly sepoliaRpcUrl: string | undefined;
  /** True in the development server. A production build never opens a local node. */
  readonly development: boolean;
}

const DEFAULT_SEASON = 'live';

/** The name of the URL query parameter that picks the season instance. */
export const SEASON_PARAMETER = 'season';

/** A name that is set, or undefined for an empty one. */
function named(value: string | undefined): string | undefined {
  return value === undefined || value === '' ? undefined : value;
}

/**
 * Picks the season instance to open: the one the URL asks for, else the default of the build.
 * A name in the URL that is not deployed is ignored. In development, a season on the local
 * node stands in when the asked season is not deployed anywhere.
 */
export function resolveSeason(
  instances: readonly SeasonInstance[],
  environment: SeasonEnvironment,
): OpenSeason | undefined {
  const usable = environment.development
    ? instances
    : instances.filter((instance) => instance.network === 'sepolia');
  const requested = named(environment.requestedSeason);
  const instance =
    (requested === undefined ? undefined : findSeasonInstance(usable, requested)) ??
    findSeasonInstance(usable, named(environment.defaultSeason) ?? DEFAULT_SEASON) ??
    usable.find((candidate) => candidate.network === 'localhost');
  if (instance === undefined) return undefined;

  const rpcUrl = instance.network === 'sepolia' ? environment.sepoliaRpcUrl : undefined;
  return { instance, network: gameNetwork(instance.network, rpcUrl) };
}

/**
 * The season instances a player can switch between: those deployed on the network of the open
 * one whose name, put in the URL, opens that very instance. The selector of the landing screen
 * is shown when there is more than one.
 */
export function seasonChoices(
  instances: readonly SeasonInstance[],
  environment: SeasonEnvironment,
): readonly SeasonInstance[] {
  const open = resolveSeason(instances, environment);
  if (open === undefined) return [];
  return instances.filter(
    (candidate) =>
      candidate.network === open.instance.network &&
      resolveSeason(instances, { ...environment, requestedSeason: candidate.season })?.instance ===
        candidate,
  );
}

/** The address of the page with `season` picked. The rest of the URL, fragment included, stays. */
export function seasonHref(href: string, season: string): string {
  const url = new URL(href);
  url.searchParams.set(SEASON_PARAMETER, season);
  return url.toString();
}

/** What this page, this build, and this environment say. */
function pageEnvironment(): SeasonEnvironment {
  return {
    requestedSeason: new URLSearchParams(window.location.search).get(SEASON_PARAMETER) ?? undefined,
    defaultSeason: import.meta.env.VITE_DEFAULT_SEASON,
    sepoliaRpcUrl: import.meta.env.VITE_SEPOLIA_RPC_URL,
    development: import.meta.env.DEV,
  };
}

/** The season instance this page opens, if one is deployed. */
export function openSeason(): OpenSeason | undefined {
  return resolveSeason(seasonInstances, pageEnvironment());
}

/** The season instances this page can switch between. */
export function openableSeasons(): readonly SeasonInstance[] {
  return seasonChoices(seasonInstances, pageEnvironment());
}
