/** An exact non negative rational number. Table odds never touch floating point. */
export interface Fraction {
  readonly num: bigint;
  readonly den: bigint;
}

export function fraction(num: number | bigint, den: number | bigint): Fraction {
  const numerator = BigInt(num);
  const denominator = BigInt(den);
  if (denominator <= 0n) {
    throw new RangeError(`Fraction denominator ${denominator} must be positive.`);
  }
  if (numerator < 0n) {
    throw new RangeError(`Fraction numerator ${numerator} must not be negative.`);
  }
  return { num: numerator, den: denominator };
}

function greatestCommonDivisor(a: bigint, b: bigint): bigint {
  let x = a;
  let y = b;
  while (y !== 0n) {
    [x, y] = [y, x % y];
  }
  return x;
}

function leastCommonMultiple(a: bigint, b: bigint): bigint {
  return (a / greatestCommonDivisor(a, b)) * b;
}

/** Brings fractions to one denominator and returns their numerators over it. */
function toCommonDenominator(fractions: readonly Fraction[]): {
  numerators: bigint[];
  denominator: bigint;
} {
  let denominator = 1n;
  for (const { den } of fractions) {
    if (den <= 0n) throw new RangeError(`Fraction denominator ${den} must be positive.`);
    denominator = leastCommonMultiple(denominator, den);
  }
  return { numerators: fractions.map(({ num, den }) => num * (denominator / den)), denominator };
}

/** Exact sum, not reduced: `num === den` means the fractions sum to one. */
export function sumFractions(fractions: readonly Fraction[]): Fraction {
  const { numerators, denominator } = toCommonDenominator(fractions);
  return { num: numerators.reduce((total, numerator) => total + numerator, 0n), den: denominator };
}

/**
 * Splits `totalSlots` between weights in proportion, with the largest remainder
 * method and a guaranteed minimum (PRD 8.5).
 *
 * Every weight whose exact quota is below `minSlots` receives `minSlots` and
 * leaves the pool; this repeats on the remaining slots until no such weight is
 * left. The other weights get the floor of their quota, and the leftover slots
 * go to the largest remainders, ties going to the lower index. The result is
 * deterministic and always sums to `totalSlots`.
 */
export function apportion(
  weights: readonly Fraction[],
  totalSlots: number,
  minSlots: number,
): number[] {
  if (!Number.isInteger(totalSlots) || totalSlots < 0) {
    throw new RangeError(`Total slots ${totalSlots} must be a whole non negative number.`);
  }
  if (!Number.isInteger(minSlots) || minSlots < 0) {
    throw new RangeError(`Minimum slots ${minSlots} must be a whole non negative number.`);
  }
  if (weights.length * minSlots > totalSlots) {
    throw new RangeError(
      `${weights.length} entries need at least ${weights.length * minSlots} slots, but only ${totalSlots} exist.`,
    );
  }
  if (weights.length === 0) {
    if (totalSlots !== 0) throw new RangeError('Cannot apportion slots between zero weights.');
    return [];
  }
  if (weights.some(({ num }) => num <= 0n)) {
    throw new RangeError('Every apportioned weight must be positive.');
  }

  const { numerators } = toCommonDenominator(weights);
  const total = BigInt(totalSlots);
  const minimum = BigInt(minSlots);

  // Fix every weight whose quota is below the minimum, then look again:
  // the weights that stay share fewer slots, so more of them can fall below it.
  const fixed = new Set<number>();
  let remaining = total;
  let freeWeight = 0n;
  let changed = true;
  while (changed) {
    changed = false;
    remaining = total - BigInt(fixed.size) * minimum;
    freeWeight = numerators.reduce(
      (sum, numerator, index) => (fixed.has(index) ? sum : sum + numerator),
      0n,
    );
    for (const [index, numerator] of numerators.entries()) {
      if (!fixed.has(index) && numerator * remaining < minimum * freeWeight) {
        fixed.add(index);
        changed = true;
      }
    }
  }

  const slots = numerators.map(() => minSlots);
  const remainders: { index: number; remainder: bigint }[] = [];
  let assigned = 0n;
  for (const [index, numerator] of numerators.entries()) {
    if (fixed.has(index)) continue;
    const product = numerator * remaining;
    const whole = product / freeWeight;
    slots[index] = Number(whole);
    assigned += whole;
    remainders.push({ index, remainder: product % freeWeight });
  }

  remainders.sort((a, b) => {
    if (a.remainder === b.remainder) return a.index - b.index;
    return a.remainder > b.remainder ? -1 : 1;
  });
  const leftover = Number(remaining - assigned);
  for (const { index } of remainders.slice(0, leftover)) {
    slots[index] = (slots[index] ?? 0) + 1;
  }
  return slots;
}
