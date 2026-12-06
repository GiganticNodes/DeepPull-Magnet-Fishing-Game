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

/**
 * Added to the stored result code when the cast hooked the object lying in the cell rather than
 * one drifting through (PRD 8.4, ADR 0015). The player decrypts it with the result.
 */
export const HOOKED_RESULT_FLAG = 8;

/** A stored result code split into the result and where the object came from. */
export interface CastResultCode {
  readonly result: CastResult;
  /**
   * True when the magnet met the object that lies in the cell: what the cast found (or left
   * there) is what the cell holds. False for an object drifting through: the cell keeps its own.
   */
  readonly hooked: boolean;
}

/** True for a stored result code: a result from 0 to 6, with or without the hooked flag. */
export function isCastResultCode(value: number): boolean {
  const result = value >= HOOKED_RESULT_FLAG ? value - HOOKED_RESULT_FLAG : value;
  return Number.isInteger(value) && isCastResult(result);
}

/**
 * Reads a stored result code (PRD 8.4).
 *
 * @throws RangeError when the value is no result code.
 */
export function decodeCastResult(value: number): CastResultCode {
  // The message never repeats the value: it is decrypted for the player only.
  if (!isCastResultCode(value)) throw new RangeError('The value is not a cast result code.');
  const hooked = value >= HOOKED_RESULT_FLAG;
  return { result: (hooked ? value - HOOKED_RESULT_FLAG : value) as CastResult, hooked };
}

/**
 * True when a cast took the object lying in its cell away, so the cell holds a new one: it hooked
 * the resident and came up empty, caught it, or set it off (ADR 0015). A drifter, a stuck
 * object, and a full cargo leave the cell as it was.
 */
export function clearsCell(code: CastResultCode): boolean {
  return (
    code.hooked &&
    (code.result === CAST_RESULT.empty ||
      code.result === CAST_RESULT.caught ||
      code.result === CAST_RESULT.hazard)
  );
}

/** The stored result code of a result. */
export function encodeCastResult(result: CastResult, hooked: boolean): number {
  return hooked ? result + HOOKED_RESULT_FLAG : result;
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
