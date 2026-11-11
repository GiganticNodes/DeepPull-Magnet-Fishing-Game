import type { Address } from 'viem';

/**
 * The Tycoon board (PRD 8.15): lifetime earnings from sales, encrypted during the season and
 * published with a proof after it. It is built from public facts only: the final earnings that
 * `publishScores` stored, the museum points, and the registration order.
 */

/** What the board reads about one registered player. */
export interface TycoonEntry {
  readonly player: Address;
  /** Position in the registration order, starting at 0. */
  readonly order: number;
  /** The final earnings `finalEarningsOf` returns once the scores are published. */
  readonly earnings: bigint;
  readonly museumPoints: number;
}

export interface TycoonRow extends TycoonEntry {
  /** Place on the board, starting at 1. Ties are always broken, so every place is unique. */
  readonly rank: number;
}

function compare(a: TycoonEntry, b: TycoonEntry): number {
  if (a.earnings !== b.earnings) return a.earnings > b.earnings ? -1 : 1;
  if (a.museumPoints !== b.museumPoints) return b.museumPoints - a.museumPoints;
  return a.order - b.order;
}

/**
 * The players by final earnings, highest first. Ties go to more museum points, then to the
 * earlier registration.
 */
export function tycoonBoard(entries: readonly TycoonEntry[]): TycoonRow[] {
  return [...entries].sort(compare).map((entry, index) => ({ ...entry, rank: index + 1 }));
}
