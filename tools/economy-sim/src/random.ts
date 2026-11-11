/**
 * A seeded source of uniform random numbers. The same seed gives the same
 * sequence on every machine, so simulation results can be compared and tested.
 */
export interface Random {
  /** A number at or above 0 and below 1. */
  next(): number;
  /** A whole number at or above 0 and below `bound`. */
  int(bound: number): number;
  /** One element of the list, each with the same chance. */
  pick<T>(values: readonly T[]): T;
}

const TWO_TO_THE_32 = 4_294_967_296;

/** The mulberry32 generator: small, fast, and good enough for a Monte Carlo economy run. */
export function createRandom(seed: number): Random {
  let state = seed >>> 0;

  const next = (): number => {
    state = (state + 0x6d2b79f5) >>> 0;
    let mixed = state;
    mixed = Math.imul(mixed ^ (mixed >>> 15), mixed | 1);
    mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61);
    return ((mixed ^ (mixed >>> 14)) >>> 0) / TWO_TO_THE_32;
  };

  const int = (bound: number): number => {
    if (!Number.isInteger(bound) || bound <= 0) {
      throw new RangeError(`Random bound ${bound} must be a positive whole number.`);
    }
    return Math.floor(next() * bound);
  };

  const pick = <T>(values: readonly T[]): T => {
    if (values.length === 0) {
      throw new RangeError('Cannot pick from an empty list.');
    }
    // The index is below the length, so the element exists.
    return values[int(values.length)] as T;
  };

  return { next, int, pick };
}

/** A seed for an independent generator, drawn from another one. */
export function drawSeed(random: Random): number {
  return Math.floor(random.next() * TWO_TO_THE_32);
}
