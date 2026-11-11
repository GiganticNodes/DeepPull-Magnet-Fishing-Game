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

/** What the build and the environment say about the season to open. */
export interface SeasonEnvironment {
  /** `VITE_DEFAULT_SEASON`: `live` when it is not set. */
  readonly defaultSeason: string | undefined;
  /** `VITE_SEPOLIA_RPC_URL`: the public endpoint of the SDK preset when it is not set. */
  readonly sepoliaRpcUrl: string | undefined;
  /** True in the development server. A production build never opens a local node. */
  readonly development: boolean;
}

const DEFAULT_SEASON = 'live';

/**
 * Picks the season instance to open. In development, a season on the local node stands in
 * when the asked season is not deployed anywhere.
 */
export function resolveSeason(
  instances: readonly SeasonInstance[],
  environment: SeasonEnvironment,
): OpenSeason | undefined {
  const usable = environment.development
    ? instances
    : instances.filter((instance) => instance.network === 'sepolia');
  const wanted =
    environment.defaultSeason === undefined || environment.defaultSeason === ''
      ? DEFAULT_SEASON
      : environment.defaultSeason;
  const instance =
    findSeasonInstance(usable, wanted) ??
    usable.find((candidate) => candidate.network === 'localhost');
  if (instance === undefined) return undefined;

  const rpcUrl = instance.network === 'sepolia' ? environment.sepoliaRpcUrl : undefined;
  return { instance, network: gameNetwork(instance.network, rpcUrl) };
}

/** The season instance this build and this environment open, if one is deployed. */
export function openSeason(): OpenSeason | undefined {
  return resolveSeason(seasonInstances, {
    defaultSeason: import.meta.env.VITE_DEFAULT_SEASON,
    sepoliaRpcUrl: import.meta.env.VITE_SEPOLIA_RPC_URL,
    development: import.meta.env.DEV,
  });
}
