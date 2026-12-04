import { LAKE_IDS, type LakeId } from '@deeppull/game-data';

import { lakeSite } from '../../systems/world-layout.ts';

/**
 * Where and how much the rain and the fireflies show (PRD 5.3), as pure rules for `Rain.tsx`
 * and `Fireflies.tsx`.
 */

/** Steps of rain: a particle system's rate rebuilds it, so the amount moves in a few steps. */
export const RAIN_STEPS = 3;

/** The step of rain for a share of rain, 0 (dry) to `RAIN_STEPS` (a downpour). */
export function rainStep(rain: number): number {
  if (rain < 0.15) return 0;
  return Math.min(RAIN_STEPS, Math.max(1, Math.ceil(rain * RAIN_STEPS - 0.25)));
}

/**
 * Seconds between two spawns of a particle system that keeps `count` particles of `lifetime`
 * seconds alive at a share `share` of its full amount.
 */
export function spawnInterval(count: number, lifetime: number, share: number): number {
  return lifetime / Math.max(1, count * Math.min(1, Math.max(0.01, share)));
}

/** Ripples show on a lake while the camera is this close to its water, in meters. */
export const RIPPLE_REACH_METERS = 160;

/** The lake whose water the camera is nearest to within `reach`, or undefined. */
export function nearestLake(x: number, z: number, reach: number): LakeId | undefined {
  let best: LakeId | undefined;
  let bestDistance = reach;
  for (const lakeId of LAKE_IDS) {
    const { center } = lakeSite(lakeId);
    const distance = Math.hypot(x - center.x, z - center.z);
    if (distance < bestDistance) {
      best = lakeId;
      bestDistance = distance;
    }
  }
  return best;
}

/**
 * The lakes with fireflies on summer nights: the reeds of Village Pond and the woods of Forest
 * Lake. The city and the quarry have none.
 */
export const FIREFLY_LAKES: readonly LakeId[] = [1, 2];

/** Fireflies show while the camera is this close to their lake, in meters. */
export const FIREFLY_REACH_METERS = 180;
