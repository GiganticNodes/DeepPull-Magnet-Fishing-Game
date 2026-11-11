/**
 * The gas money of the session key (PRD 13.4). The key pays for every gameplay transaction,
 * so the player has to know before it runs dry.
 */

/**
 * Gas a cast is budgeted with. The largest cast measured on the mock uses 8.24 million gas
 * (`packages/contracts/GAS.md`), and a cast is the most common and one of the most expensive
 * moves, so it stands for a move here.
 */
export const TYPICAL_MOVE_GAS = 9_000_000n;

/** Below this many moves the player is warned and offered a top up. */
export const LOW_GAS_MOVES = 5;

/** Moves are shown up to this number; more reads as plenty. */
export const PLENTY_OF_MOVES = 99;

/**
 * How many casts a balance pays for at a gas price, rounded down and capped at
 * `PLENTY_OF_MOVES + 1`.
 */
export function movesLeft(balanceWei: bigint, gasPriceWei: bigint): number {
  const cap = BigInt(PLENTY_OF_MOVES + 1);
  if (gasPriceWei <= 0n) return Number(cap);
  const moves = balanceWei / (gasPriceWei * TYPICAL_MOVE_GAS);
  return Number(moves > cap ? cap : moves);
}

export function isGasLow(moves: number): boolean {
  return moves < LOW_GAS_MOVES;
}

/** The gas left, in words: `Gas for about 12 casts`. */
export function describeGas(moves: number): string {
  if (moves > PLENTY_OF_MOVES) return 'Gas for plenty of casts';
  if (moves === 0) return 'Out of gas';
  return moves === 1 ? 'Gas for about 1 cast' : `Gas for about ${moves} casts`;
}
