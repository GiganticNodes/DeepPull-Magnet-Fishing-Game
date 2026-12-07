import {
  MAGNET_LEVELS,
  TOOL_CLASSES,
  forClass,
  forLevel,
  type MagnetLevel,
  type PerClass,
  type PerLevel,
  type ToolClass,
} from './types.ts';

/** Lifting capacity in grams per tool class and magnet level (PRD 8.2). */
export const MAGNET_CAPACITY_GRAMS: PerClass<PerLevel<number>> = [
  [2_000, 3_500, 5_000],
  [10_000, 17_000, 25_000],
  [45_000, 70_000, 100_000],
  [400_000, 900_000, 1_500_000],
];

/**
 * Coin price of each magnet level (PRD 9.2, ADR 0017). Level 1 is 0: it comes with the
 * starting kit (class 1) or with the vehicle (classes 2 to 4).
 */
export const MAGNET_LEVEL_PRICES: PerClass<PerLevel<number>> = [
  [0, 250, 600],
  [0, 2_000, 3_200],
  [0, 7_000, 8_000],
  [0, 15_000, 22_000],
];

/**
 * Coin price of each cable level (PRD 9.2, ADR 0017). Level 1 is included at registration. Level 2
 * opens the deep middle from the nearest bank since the reach is measured from where the player
 * stands (ADR 0016); level 3 reaches every cell from every bank.
 */
export const CABLE_LEVEL_PRICES: PerLevel<number> = [0, 900, 3_500];

/**
 * How far the cable reaches per level, in cells (PRD 5.2, ADR 0016): the distance between the
 * middle of the shore cell the player casts from and the middle of the target cell, straight line.
 * Level 1 reaches 3 cells (9 m), level 2 reaches 5 (15 m, the middle from the nearest bank), and
 * level 3 reaches every cell from every shore cell (the farthest is about 15.6 cells away).
 */
export const CABLE_REACH_CELLS: PerLevel<number> = [3, 5, 16];

/**
 * Minimum seconds between two casts of a player, enforced on chain (PRD 8.2, ADR 0020). The same
 * 8 s for every class: well below the client's cast animation (at least 10.5 s), so a person never
 * waits on it, and still a cap for a script that calls the contract directly.
 */
export const MIN_CAST_INTERVAL_SECONDS: PerClass<number> = [8, 8, 8, 8];

/**
 * Target seconds for a whole cast cycle: send, confirm, decrypt, animate (PRD 8.2, ADR 0020). With
 * the interval below the animation, the cycle is the animation plus the chain latency, which is the
 * same for every class.
 */
export const CAST_CYCLE_TARGET_SECONDS: PerClass<number> = [20, 20, 20, 20];

/**
 * Sale price multiplier of a direct item by its class (PRD 9.1, ADR 0017). The product with the
 * tier base value is rounded half up to whole coins (`itemSellPrice`).
 */
export const CLASS_VALUE_MULTIPLIER: PerClass<number> = [1, 2.5, 6, 14];

/** A stuck item weighing at most this many times the capacity reads as Almost (PRD 8.4). */
export const STRAIN_ALMOST_FACTOR = 2;

/** A stuck item weighing at most this many times the capacity reads as Heavy (PRD 8.4). */
export const STRAIN_HEAVY_FACTOR = 8;

export function magnetCapacityGrams(toolClass: ToolClass, level: MagnetLevel): number {
  return forLevel(forClass(MAGNET_CAPACITY_GRAMS, toolClass), level);
}

export interface ToolRequirement {
  readonly toolClass: ToolClass;
  readonly level: MagnetLevel;
}

/**
 * The smallest tool class and magnet level that lifts the weight, scanning
 * classes and then levels in ascending order. Undefined when nothing can lift it.
 */
export function minTool(grams: number): ToolRequirement | undefined {
  for (const toolClass of TOOL_CLASSES) {
    for (const level of MAGNET_LEVELS) {
      if (grams <= magnetCapacityGrams(toolClass, level)) return { toolClass, level };
    }
  }
  return undefined;
}
