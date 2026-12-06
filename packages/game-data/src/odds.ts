import type { PerClass, PerLake, PerTier, PerZone } from './types.ts';

/** Every authored weight row sums to this value (PRD 8.5). */
export const WEIGHT_DENOMINATOR = 256;

/** Number of values of a 16 bit cell roll. Generated tables apportion this many slots. */
export const ROLL_SLOTS = 65_536;

/**
 * Chance, out of 256, that a cast hooks the object lying in the cell (PRD 8.4, ADR 0015).
 * Otherwise the magnet meets an object drifting through, drawn fresh from the same lake zone
 * table: casting twice at one cell does not have to give the same result.
 */
export const RESIDENT_HOOK_WEIGHT = 128;

export interface CategoryWeights {
  readonly empty: number;
  readonly item: number;
  readonly container: number;
  readonly hazard: number;
}

/** What a cell holds, by zone (PRD 8.5). */
export const ZONE_CATEGORY_WEIGHTS: PerZone<CategoryWeights> = [
  { empty: 52, item: 170, container: 22, hazard: 12 },
  { empty: 46, item: 162, container: 34, hazard: 14 },
  { empty: 40, item: 152, container: 48, hazard: 16 },
];

/** Tier of a direct item, by zone, from Junk to Legendary (PRD 8.5). */
export const ZONE_TIER_WEIGHTS: PerZone<PerTier<number>> = [
  [100, 90, 44, 16, 5, 1],
  [76, 90, 56, 24, 8, 2],
  [56, 84, 66, 34, 12, 4],
];

/**
 * Class of an object, by lake (PRD 8.5). A class that cannot be used at a lake
 * has weight 0 there, so nothing unliftable ever spawns.
 */
export const LAKE_CLASS_WEIGHTS: PerLake<PerClass<number>> = [
  [200, 44, 12, 0],
  [144, 112, 0, 0],
  [48, 96, 72, 40],
  [16, 48, 104, 88],
];
