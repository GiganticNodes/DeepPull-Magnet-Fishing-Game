import { STRAIN_ALMOST_FACTOR, STRAIN_HEAVY_FACTOR } from './tools.ts';

/**
 * Result codes of a cast (PRD 8.4). The contract stores the code encrypted in the cast record;
 * only the player may decrypt it before the season reveal.
 */
export const CAST_RESULT = {
  empty: 0,
  caught: 1,
  hazard: 2,
  cargoFull: 3,
  stuckAlmost: 4,
  stuckHeavy: 5,
  stuckImmovable: 6,
} as const;

export type CastResult = (typeof CAST_RESULT)[keyof typeof CAST_RESULT];

/** A result that left the object on the lakebed because the magnet could not lift it. */
export type StuckResult =
  | typeof CAST_RESULT.stuckAlmost
  | typeof CAST_RESULT.stuckHeavy
  | typeof CAST_RESULT.stuckImmovable;

/** All seven results in code order. */
export const CAST_RESULTS: readonly CastResult[] = Object.values(CAST_RESULT);

export function isCastResult(value: number): value is CastResult {
  return (CAST_RESULTS as readonly number[]).includes(value);
}

export function isStuckResult(result: CastResult): result is StuckResult {
  return result >= CAST_RESULT.stuckAlmost;
}

/** What a stuck cast tells the player about the weight on the magnet (PRD 8.4). */
export interface StrainBound {
  /** The object weighs more than this many grams. */
  readonly aboveGrams: number;
  /** The object weighs at most this many grams. Undefined for Immovable: there is no bound. */
  readonly atMostGrams: number | undefined;
}

/**
 * The weight range a stuck result reveals for a magnet of the given capacity: Almost is at most
 * 2 times the capacity, Heavy at most 8 times, Immovable anything above that.
 */
export function strainBound(result: StuckResult, capacityGrams: number): StrainBound {
  const almost = STRAIN_ALMOST_FACTOR * capacityGrams;
  const heavy = STRAIN_HEAVY_FACTOR * capacityGrams;
  switch (result) {
    case CAST_RESULT.stuckAlmost:
      return { aboveGrams: capacityGrams, atMostGrams: almost };
    case CAST_RESULT.stuckHeavy:
      return { aboveGrams: almost, atMostGrams: heavy };
    case CAST_RESULT.stuckImmovable:
      return { aboveGrams: heavy, atMostGrams: undefined };
  }
}
