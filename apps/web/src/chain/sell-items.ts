import { SELL_ITEMS_BATCH_MAX, type ToolClass } from '@deeppull/game-data';

import {
  runTransaction,
  type TransactionFailure,
  type TransactionMachine,
} from './transaction-machine.ts';

/**
 * A sale at the merchant (PRD 8.7, ADR 0019): chosen catches (`sellItems`) or whole holds
 * (`sellCargo`, "Sell all"). The contract takes at most `SELL_ITEMS_BATCH_MAX` records per call,
 * so a larger choice becomes several transactions of the session key, sent one after another
 * through one machine and shown as one action with one progress indicator.
 */

/** One transaction of a sale, with the coins the player's own decrypted records say it brings. */
export type SaleStep =
  | {
      readonly kind: 'items';
      readonly vehicleClass: ToolClass;
      readonly recordIds: readonly bigint[];
      readonly value: bigint;
    }
  | { readonly kind: 'hold'; readonly vehicleClass: ToolClass; readonly value: bigint };

/** A catch chosen for sale. */
export interface ChosenItem {
  readonly vehicleClass: ToolClass;
  readonly recordId: bigint;
  readonly value: bigint;
}

/**
 * The transactions that sell chosen catches: grouped by hold in class order, oldest record
 * first, at most `cap` records each.
 */
export function itemSaleSteps(
  items: readonly ChosenItem[],
  cap: number = SELL_ITEMS_BATCH_MAX,
): SaleStep[] {
  if (!Number.isInteger(cap) || cap < 1)
    throw new RangeError('A sale batch holds at least one record.');
  const sorted = [...items].sort(
    (a, b) =>
      a.vehicleClass - b.vehicleClass ||
      (a.recordId < b.recordId ? -1 : a.recordId > b.recordId ? 1 : 0),
  );
  const steps: SaleStep[] = [];
  let open: { vehicleClass: ToolClass; recordIds: bigint[]; value: bigint } | undefined;
  for (const item of sorted) {
    if (open?.recordIds.at(-1) === item.recordId && open.vehicleClass === item.vehicleClass) {
      continue;
    }
    if (open?.vehicleClass !== item.vehicleClass || open.recordIds.length >= cap) {
      if (open !== undefined) steps.push({ kind: 'items', ...open });
      open = { vehicleClass: item.vehicleClass, recordIds: [], value: 0n };
    }
    open.recordIds.push(item.recordId);
    open.value += item.value;
  }
  if (open !== undefined) steps.push({ kind: 'items', ...open });
  return steps;
}

/** A hold to sell whole, with the coins its decrypted cargo is worth. */
export interface LoadedHold {
  readonly vehicleClass: ToolClass;
  readonly value: bigint;
}

/** The transactions of "Sell all": one `sellCargo` per hold that carries something. */
export function holdSaleSteps(holds: readonly LoadedHold[]): SaleStep[] {
  return holds.map((hold) => ({
    kind: 'hold',
    vehicleClass: hold.vehicleClass,
    value: hold.value,
  }));
}

/** The record ids a sale marks sold on their own. */
export function soldRecordIds(steps: readonly SaleStep[]): bigint[] {
  return steps.flatMap((step) => (step.kind === 'items' ? [...step.recordIds] : []));
}

/** The coins of the steps, as the decrypted records priced them. */
export function saleValue(steps: readonly SaleStep[]): bigint {
  return steps.reduce((total, step) => total + step.value, 0n);
}

/** How far a sale got: transactions confirmed out of all of them. */
export interface SaleProgress {
  readonly done: number;
  readonly total: number;
}

export interface SaleIo {
  /** Sends one transaction of the sale and resolves to its hash. */
  readonly send: (step: SaleStep) => Promise<`0x${string}`>;
  readonly confirm: (hash: `0x${string}`) => Promise<void>;
  readonly describeFailure: (error: unknown) => TransactionFailure;
  /** Called before the first transaction and after each confirmed one. */
  readonly onProgress?: (progress: SaleProgress) => void;
  /** Called as soon as a transaction is confirmed, before the next one is sent. */
  readonly onStepDone?: (step: SaleStep) => void;
}

export type SaleOutcome =
  | { readonly ok: true; readonly done: readonly SaleStep[] }
  | {
      readonly ok: false;
      /** The transactions that went through before the failure: they stay sold. */
      readonly done: readonly SaleStep[];
      /** The failed transaction and the ones after it. */
      readonly left: readonly SaleStep[];
      readonly failure: TransactionFailure;
    };

/**
 * Sends the transactions of a sale one after another through one machine, the action `sell`.
 * It stops at the first failure; what went through stays sold, and `left` can be sent again.
 */
export async function runSale(
  machine: TransactionMachine,
  steps: readonly SaleStep[],
  io: SaleIo,
): Promise<SaleOutcome> {
  const done: SaleStep[] = [];
  io.onProgress?.({ done: 0, total: steps.length });
  for (const [index, step] of steps.entries()) {
    const outcome = await runTransaction(machine, {
      action: 'sell',
      submit: () => io.send(step),
      confirm: io.confirm,
      describeFailure: io.describeFailure,
    });
    if (!outcome.ok) {
      return { ok: false, done, left: steps.slice(index), failure: outcome.failure };
    }
    done.push(step);
    io.onStepDone?.(step);
    io.onProgress?.({ done: done.length, total: steps.length });
  }
  return { ok: true, done };
}
