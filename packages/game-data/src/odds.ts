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

/** What a cell holds, by zone (PRD 8.5, ADR 0017). */
export const ZONE_CATEGORY_WEIGHTS: PerZone<CategoryWeights> = [
  { empty: 32, item: 184, container: 28, hazard: 12 },
  { empty: 30, item: 174, container: 38, hazard: 14 },
  { empty: 26, item: 162, container: 52, hazard: 16 },
];

/**
 * Tier of a direct item, by zone, from Junk to Legendary (PRD 8.5, ADR 0017). At Shore a cast
 * meets a Rare or better item about one time in five (184 / 256 x 71 / 256) and a Legendary
 * one about one time in ninety (184 / 256 x 4 / 256).
 */
export const ZONE_TIER_WEIGHTS: PerZone<PerTier<number>> = [
  [50, 75, 60, 45, 22, 4],
  [36, 66, 62, 56, 28, 8],
  [24, 56, 62, 64, 36, 14],
];

/**
 * Class of an object, by lake and zone (PRD 8.5, ADR 0017): heavy things lie deeper, so the Shore
 * of every lake leans on class 1 and the heavy classes sit in the Mid and Deep zones. A class that
 * cannot be used at a lake has weight 0 there, so nothing unliftable ever spawns.
 */
export const LAKE_ZONE_CLASS_WEIGHTS: PerLake<PerZone<PerClass<number>>> = [
  // Village Pond: classes 1 to 3.
  [
    [224, 28, 4, 0],
    [192, 48, 16, 0],
    [152, 72, 32, 0],
  ],
  // Forest Lake: classes 1 and 2.
  [
    [208, 48, 0, 0],
    [144, 112, 0, 0],
    [96, 160, 0, 0],
  ],
  // City River: classes 1 to 4.
  [
    [160, 56, 28, 12],
    [40, 104, 72, 40],
    [16, 80, 96, 64],
  ],
  // Quarry Lake: classes 1 to 4.
  [
    [144, 48, 40, 24],
    [16, 48, 104, 88],
    [8, 32, 104, 112],
  ],
];

/**
 * Inside one pool of a lake zone table (the items of one class and tier, or the containers of one
 * class), an object that the level 1 magnet of its class lifts weighs this much against 1 for a
 * heavier one (PRD 8.5, ADR 0017). At Shore a starting rope mostly meets what it can lift; Mid and
 * Deep split every pool evenly. Hazards are always split evenly.
 */
export const ZONE_LIGHT_FAVOUR: PerZone<number> = [4, 1, 1];

/**
 * Beginner luck (PRD 8.4, ADR 0017): a player's first casts read the lake's beginner table instead
 * of the cell. It holds only class 1 objects the rope magnet lifts at level 1, so it is never Empty,
 * never a hazard, and never stuck.
 */
export const BEGINNER_LUCK_CASTS = 15;

/** What a beginner cast meets (PRD 8.4). Empty and hazard stay 0. */
export const BEGINNER_CATEGORY_WEIGHTS: CategoryWeights = {
  empty: 0,
  item: 224,
  container: 32,
  hazard: 0,
};

/**
 * Tier of a beginner item, from Junk to Legendary (PRD 8.4). Every tier from Uncommon up weighs
 * more than in the Shore row, most of all Uncommon and Rare; Epic and Legendary rise only a little,
 * so the luck is a good start rather than a windfall.
 */
export const BEGINNER_TIER_WEIGHTS: PerTier<number> = [32, 64, 74, 58, 23, 5];
