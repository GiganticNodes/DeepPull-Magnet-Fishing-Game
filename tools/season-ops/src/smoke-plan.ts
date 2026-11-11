import {
  CAST_RESULTS,
  CELL_COOLDOWN_SECONDS,
  CELL_COUNT,
  CODE_RANGES,
  LAKE,
  MAIN_PROGRESSION,
  TOWN,
  cargoSku,
  cellZone,
  isCastResult,
  shopItemBySku,
  type CastResult,
  type ToolClass,
} from '@deeppull/game-data';

/**
 * The pure parts of the smoke test: where it plays, which cell it casts at next, which results
 * it still waits for, what it buys, and how timings are summarized.
 */

/** The smoke test plays with the starting kit: the rope from the starter car at Village Pond. */
export const SMOKE_LAKE = LAKE.villagePond;
export const SMOKE_TOOL: ToolClass = 1;
export const SMOKE_VEHICLE: ToolClass = 1;
export const TOWN_ID = TOWN.id;

/** The cells the level 1 cable reaches: the shore zone of a lake. */
export const SHORE_CELLS: readonly number[] = Array.from(
  { length: CELL_COUNT },
  (_, cell) => cell,
).filter((cell) => cellZone(cell) === 0);

/** What the chain says about a cell of the player's lakebed. */
export interface CellState {
  readonly cell: number;
  readonly generated: boolean;
  /** Timestamp of the last cast at the cell. */
  readonly lastCastAt: number;
}

/** When a cell can be cast at again. */
export function cellReadyAt(state: CellState): number {
  return state.generated ? state.lastCastAt + CELL_COOLDOWN_SECONDS : 0;
}

/**
 * The cell to cast at next: the first one that is ready at `now`, else the one that is ready
 * first, with the time to wait for it.
 */
export function pickCell(
  cells: readonly CellState[],
  now: number,
): { readonly cell: number; readonly readyAt: number } {
  let best: { cell: number; readyAt: number } | undefined;
  for (const state of cells) {
    const readyAt = cellReadyAt(state);
    if (readyAt <= now) return { cell: state.cell, readyAt };
    if (best === undefined || readyAt < best.readyAt) best = { cell: state.cell, readyAt };
  }
  if (best === undefined) throw new RangeError('There is no cell to cast at.');
  return best;
}

/** How often each result appeared. */
export type ResultTally = ReadonlyMap<CastResult, number>;

/** Adds one decrypted result code to a tally. */
export function tallyResult(tally: ResultTally, code: bigint): Map<CastResult, number> {
  const result = Number(code);
  if (!isCastResult(result)) throw new RangeError('A decrypted result is not a result code.');
  const next = new Map(tally);
  next.set(result, (tally.get(result) ?? 0) + 1);
  return next;
}

/** The results that have not appeared yet, in code order. */
export function missingResults(tally: ResultTally): CastResult[] {
  return CAST_RESULTS.filter((result) => (tally.get(result) ?? 0) === 0);
}

/** True when the item code of an outcome word is a container. */
export function isContainerCode(code: number): boolean {
  return code >= CODE_RANGES.container.first && code <= CODE_RANGES.container.last;
}

/**
 * What the smoke test tries to buy, best first: the purchases of the main progression and the
 * cargo upgrades of the starter car, those the balance covers ahead of the others. The contract
 * decides which public prerequisites are met; a purchase the balance does not cover still runs
 * both steps and finalizes as unpaid.
 *
 * @param coins The decrypted coin balance.
 */
export function purchaseCandidates(coins: bigint): number[] {
  const skus = [...new Set([...MAIN_PROGRESSION, cargoSku(1, 2), cargoSku(1, 3)])];
  const affordable = skus.filter((sku) => BigInt(shopItemBySku(sku).price) <= coins);
  const rest = skus.filter((sku) => !affordable.includes(sku));
  return [...affordable, ...rest];
}

/**
 * Gas money for a number of transactions of one gas limit at a fee per gas: what a session key
 * receives at a time.
 */
export function gasMoney(gasLimit: bigint, maxFeePerGas: bigint, transactions: number): bigint {
  return gasLimit * maxFeePerGas * BigInt(transactions);
}

/** Smallest, middle, and largest of a set of measurements. */
export interface Summary {
  readonly count: number;
  readonly min: number;
  readonly median: number;
  readonly max: number;
}

export function summarize(values: readonly number[]): Summary | undefined {
  if (values.length === 0) return undefined;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  const median =
    sorted.length % 2 === 1
      ? (sorted[middle] ?? 0)
      : ((sorted[middle - 1] ?? 0) + (sorted[middle] ?? 0)) / 2;
  return {
    count: sorted.length,
    min: sorted[0] ?? 0,
    median,
    max: sorted[sorted.length - 1] ?? 0,
  };
}
