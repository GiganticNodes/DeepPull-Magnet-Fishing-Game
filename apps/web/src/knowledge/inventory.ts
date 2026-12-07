import {
  CAST_RESULT,
  TOOL_CLASSES,
  contentByCode,
  contentValue,
  lakebedEntryByCode,
  unpackOutcomeWord,
  type Container,
  type ContainerContent,
  type DirectItem,
  type ToolClass,
} from '@deeppull/game-data';

import type { OwnRecord } from '../state/record-book.ts';

/**
 * What the player carries (PRD 8.6 and 8.7): the catches of each vehicle's current cargo
 * epoch, read from the decrypted record book. A record of an older epoch was sold with its hold,
 * and a record marked sold was sold on its own (ADR 0019).
 */

/** One catch in a hold. */
export type HeldItem =
  | {
      readonly kind: 'item';
      readonly record: OwnRecord;
      readonly item: DirectItem;
      readonly grams: number;
      readonly value: number;
    }
  | {
      readonly kind: 'container';
      readonly record: OwnRecord;
      readonly container: Container;
      readonly grams: number;
      /** What the container held, once opened. */
      readonly content: ContainerContent | undefined;
      /** Coins the content adds to the cargo: 0 while closed and for a treasure map. */
      readonly value: number;
    };

export interface CargoHold {
  readonly vehicleClass: ToolClass;
  readonly items: readonly HeldItem[];
  /** Containers of this hold that are still closed: they sell for nothing. */
  readonly unopened: readonly HeldItem[];
}

/** The public facts of the player the inventory needs. */
export interface Holder {
  readonly magnetLevel: readonly number[];
  readonly cargoEpoch: readonly number[];
}

/** A caught record as an item of the hold. Errors never repeat a decrypted value. */
export function heldItem(record: OwnRecord): HeldItem {
  const fields = unpackOutcomeWord(record.outcome);
  const entry = lakebedEntryByCode(fields.code);
  if (entry.kind === 'hazard') throw new RangeError(`Record ${record.id} holds a hazard.`);
  if (entry.kind === 'item') {
    return { kind: 'item', record, item: entry, grams: fields.grams, value: fields.value };
  }
  const content =
    record.opened && record.contentCode !== 0 ? contentByCode(record.contentCode) : undefined;
  return {
    kind: 'container',
    record,
    container: entry,
    grams: fields.grams,
    content,
    value: content === undefined ? 0 : contentValue(content.code),
  };
}

/** The holds of every owned vehicle, in class order. */
export function inventoryOf(records: readonly OwnRecord[], holder: Holder): CargoHold[] {
  return TOOL_CLASSES.filter((vehicleClass) => (holder.magnetLevel[vehicleClass - 1] ?? 0) > 0).map(
    (vehicleClass) => {
      const epoch = holder.cargoEpoch[vehicleClass - 1] ?? 0;
      const items = records
        .filter(
          (record) =>
            record.vehicleClass === vehicleClass &&
            record.cargoEpoch === epoch &&
            !record.sold &&
            record.result === CAST_RESULT.caught,
        )
        .map(heldItem);
      return {
        vehicleClass,
        items,
        unopened: items.filter((held) => held.kind === 'container' && !held.record.opened),
      };
    },
  );
}

/** Seconds before the season end in which unsold cargo is warned about (PRD 8.7). */
export const LAST_DAY_SECONDS = 24 * 60 * 60;

export type SaleWarning =
  | { readonly kind: 'unopened'; readonly count: number }
  | { readonly kind: 'lastDay'; readonly secondsLeft: number };

/**
 * What the player should know before selling a hold, or while one is still unsold.
 *
 * @param hasCargo Whether the hold carries anything: weight or value.
 */
export function saleWarnings(
  hold: CargoHold,
  hasCargo: boolean,
  now: number,
  seasonEnd: number,
): SaleWarning[] {
  const warnings: SaleWarning[] = [];
  if (hold.unopened.length > 0) warnings.push({ kind: 'unopened', count: hold.unopened.length });
  const secondsLeft = seasonEnd - now;
  if (hasCargo && secondsLeft > 0 && secondsLeft <= LAST_DAY_SECONDS) {
    warnings.push({ kind: 'lastDay', secondsLeft });
  }
  return warnings;
}
