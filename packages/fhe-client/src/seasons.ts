import type { SeasonDeployment } from './codegen/emit.ts';
import { DEPLOYMENTS } from './generated/deployments.ts';
import type { NetworkName } from './networks.ts';

/** One deployed season of the game. A season is one immutable contract instance. */
export type SeasonInstance = SeasonDeployment;

export type SeasonPhase = 'upcoming' | 'running' | 'ended';

/** Every season instance recorded in `packages/contracts/deployments`. */
export const seasonInstances: readonly SeasonInstance[] = DEPLOYMENTS;

/**
 * Finds a season instance by name. When several networks hold a season of that name and none
 * is asked for, Sepolia wins: the local node is a development target.
 */
export function findSeasonInstance(
  instances: readonly SeasonInstance[],
  season: string,
  network?: NetworkName,
): SeasonInstance | undefined {
  const matches = instances.filter(
    (instance) =>
      instance.season === season && (network === undefined || instance.network === network),
  );
  return matches.find((instance) => instance.network === 'sepolia') ?? matches[0];
}

/** Finds a recorded season instance by name. */
export function getSeasonInstance(
  season: string,
  network?: NetworkName,
): SeasonInstance | undefined {
  return findSeasonInstance(seasonInstances, season, network);
}

/** Whether a season has started and whether it is over, at a Unix time in seconds. */
export function seasonPhase(instance: SeasonInstance, nowSeconds: number): SeasonPhase {
  if (nowSeconds < instance.seasonStart) return 'upcoming';
  return nowSeconds < instance.seasonEnd ? 'running' : 'ended';
}
