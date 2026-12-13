import type { ToolClass } from '@deeppull/game-data';

import {
  holdSaleSteps,
  itemSaleSteps,
  type ChosenItem,
  type SaleProgress,
  type SaleStep,
} from '../../chain/sell-items.ts';
import type { CargoHold, HeldItem } from '../../knowledge/inventory.ts';
import { formatCoins } from '../../lib/format.ts';
import type { CargoReading } from './sale-gate.ts';

/**
 * What the player chooses at the merchant's counter (PRD 8.7, ADR 0019): catches ticked one by
 * one or a hold at a time, or every hold at once. Pure; the values are the player's own
 * decrypted records and cargo, which stay in memory.
 */

/** A catch that can be sold on its own: an item, or a container that was opened. */
export function sellsOnItsOwn(held: HeldItem): boolean {
  return held.kind === 'item' || held.record.opened;
}

/** The catches of a hold, newest first: what the counter lists. */
export function listed(hold: CargoHold): HeldItem[] {
  return [...hold.items].sort((a, b) =>
    a.record.id < b.record.id ? 1 : a.record.id > b.record.id ? -1 : 0,
  );
}

/** The catches of a hold that can be ticked. */
export function choosable(hold: CargoHold): HeldItem[] {
  return listed(hold).filter(sellsOnItsOwn);
}

/** The check box of a hold: ticked when all its choosable catches are, a dash when some are. */
export function holdChoice(
  hold: CargoHold,
  selected: ReadonlySet<bigint>,
): { readonly checked: boolean; readonly indeterminate: boolean } {
  const ids = choosable(hold).map((held) => held.record.id);
  const ticked = ids.filter((id) => selected.has(id)).length;
  return {
    checked: ids.length > 0 && ticked === ids.length,
    indeterminate: ticked > 0 && ticked < ids.length,
  };
}

/** The selection with `ids` ticked or cleared. */
export function toggled(
  selected: ReadonlySet<bigint>,
  ids: readonly bigint[],
  on: boolean,
): ReadonlySet<bigint> {
  const next = new Set(selected);
  for (const id of ids) {
    if (on) next.add(id);
    else next.delete(id);
  }
  return next;
}

/**
 * The ticked catches still in a hold, with their coins. A catch that left the hold (sold,
 * or its hold sold whole) drops out of the choice by itself. A closed container is in the choice
 * only when the player ticked it on its own: it sells for nothing, after a confirmation.
 */
export function chosenItems(
  holds: readonly CargoHold[],
  selected: ReadonlySet<bigint>,
): ChosenItem[] {
  return holds.flatMap((hold) =>
    listed(hold)
      .filter((held) => selected.has(held.record.id))
      .map((held) => ({
        vehicleClass: hold.vehicleClass,
        recordId: held.record.id,
        value: BigInt(held.value),
      })),
  );
}

/** The ticked catches that are closed containers: the sale asks first (`closedSaleLine`). */
export function closedChosen(holds: readonly CargoHold[], selected: ReadonlySet<bigint>): bigint[] {
  return holds.flatMap((hold) =>
    hold.unopened.filter((held) => selected.has(held.record.id)).map((held) => held.record.id),
  );
}

/** A hold as "Sell all" sees it: its catches and its decrypted cargo, once read. */
export interface HoldForSale {
  readonly vehicleClass: ToolClass;
  /** The catches of the hold in the record book; undefined when the book holds none for it. */
  readonly hold: CargoHold | undefined;
  readonly cargo: { readonly grams: bigint; readonly value: bigint } | undefined;
}

/**
 * The transactions of "Sell all": every catch that sells on its own, never a closed container
 * (it would sell for nothing: it stays in the hold until it is opened, or sold on its own after
 * a confirmation). A hold without a closed container goes whole in one `sellCargo`; a hold with
 * one sells its other catches by record (`sellItems`, ADR 0019). When the catches could not be
 * read (`booked` false, a relayer outage), the closed containers cannot be told apart: every
 * loaded hold goes whole, as the counter warns, so the cargo is never locked.
 */
export function sellAllSteps(holds: readonly HoldForSale[], booked: boolean): SaleStep[] {
  const whole: { vehicleClass: ToolClass; value: bigint }[] = [];
  const items: ChosenItem[] = [];
  for (const { vehicleClass, hold, cargo } of holds) {
    if (cargo === undefined || (cargo.grams === 0n && cargo.value === 0n)) continue;
    if (!booked || hold === undefined || hold.unopened.length === 0) {
      whole.push({ vehicleClass, value: cargo.value });
      continue;
    }
    for (const held of choosable(hold)) items.push(chosenItem(hold, held));
  }
  return [...holdSaleSteps(whole), ...itemSaleSteps(items)].sort(
    (a, b) => a.vehicleClass - b.vehicleClass,
  );
}

/** One catch as a choice of its own: the quick sale of a row. */
export function chosenItem(hold: CargoHold, held: HeldItem): ChosenItem {
  return { vehicleClass: hold.vehicleClass, recordId: held.record.id, value: BigInt(held.value) };
}

/** How far the read of every hold got, for the gate of "Sell all". */
export function cargoReading(cargoes: {
  readonly value: readonly { readonly grams: bigint; readonly value: bigint }[] | undefined;
  readonly isError: boolean;
}): CargoReading {
  if (cargoes.isError) return 'failed';
  if (cargoes.value === undefined) return 'reading';
  return cargoes.value.some((cargo) => cargo.grams > 0n || cargo.value > 0n) ? 'loaded' : 'empty';
}

/** The label of the button that sells the ticked catches. */
export function sellSelectedLabel(count: number, coins: bigint): string {
  return count === 0 ? 'Sell selected' : `Sell selected (${count}): ${formatCoins(coins)} coins`;
}

/** The label of the button that sells every hold. */
export function sellAllLabel(coins: bigint | undefined): string {
  return coins === undefined ? 'Sell all' : `Sell all: ${formatCoins(coins)} coins`;
}

/** The line of a sale sent in several transactions: one progress for the whole action. */
export function saleProgressLine(progress: SaleProgress): string | undefined {
  if (progress.total <= 1) return undefined;
  const part = Math.min(progress.done + 1, progress.total);
  return `Selling, part ${part} of ${progress.total}.`;
}
