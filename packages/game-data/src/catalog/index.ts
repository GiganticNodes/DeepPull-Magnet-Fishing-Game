import { TIERS } from '../tiers.ts';
import { CLASS_VALUE_MULTIPLIER } from '../tools.ts';
import { forClass } from '../types.ts';
import { CONTAINERS, type Container } from './containers.ts';
import { HAZARD_PENALTY_BY_CLASS, HAZARDS, type Hazard } from './hazards.ts';
import { DIRECT_ITEMS, type DirectItem } from './items.ts';

export * from './containers.ts';
export * from './contents.ts';
export * from './hazards.ts';
export * from './items.ts';

/** Code 0 means an empty cell. */
export const EMPTY_CODE = 0;

/**
 * Stable code ranges (PRD 10). Direct items use two blocks: codes 1 to 48, and codes 62 to 100
 * added after the hazards (ADR 0022). The contract classifies an encrypted code with these
 * bounds: 58 to 61 is a hazard (both bounds are checked, since items follow the hazards), 49 to
 * 57 is a container. Lakebed codes stay below 128, the width of the museum's item mask.
 */
export const CODE_RANGES = {
  item: { first: 1, last: 48 },
  extraItem: { first: 62, last: 100 },
  container: { first: 49, last: 57 },
  hazard: { first: 58, last: 61 },
  content: { first: 101, last: 124 },
} as const;

/** The code ranges an entry of each kind may use. */
export const CODE_RANGES_BY_KIND = {
  item: [CODE_RANGES.item, CODE_RANGES.extraItem],
  container: [CODE_RANGES.container],
  hazard: [CODE_RANGES.hazard],
  content: [CODE_RANGES.content],
} as const;

function inRange(code: number, range: { readonly first: number; readonly last: number }): boolean {
  return code >= range.first && code <= range.last;
}

/** True for a direct item code: 1 to 48 or 62 to 100. */
export function isItemCode(code: number): boolean {
  return inRange(code, CODE_RANGES.item) || inRange(code, CODE_RANGES.extraItem);
}

/** True for a container code: 49 to 57. */
export function isContainerCode(code: number): boolean {
  return inRange(code, CODE_RANGES.container);
}

/** True for a hazard code: 58 to 61. Item codes follow the hazards, so both bounds count. */
export function isHazardCode(code: number): boolean {
  return inRange(code, CODE_RANGES.hazard);
}

/** True for a container content code: 101 to 124. */
export function isContentCode(code: number): boolean {
  return inRange(code, CODE_RANGES.content);
}

/** Anything a lakebed cell can hold. */
export type LakebedEntry = DirectItem | Container | Hazard;

/**
 * All 100 lakebed entries by kind: the 87 direct items, then the containers, then the hazards,
 * each kind in code order.
 */
export const LAKEBED_ENTRIES: readonly LakebedEntry[] = [
  ...DIRECT_ITEMS,
  ...CONTAINERS,
  ...HAZARDS,
];

const ENTRY_BY_CODE = new Map(LAKEBED_ENTRIES.map((entry) => [entry.code, entry]));

export function lakebedEntryByCode(code: number): LakebedEntry {
  const entry = ENTRY_BY_CODE.get(code);
  if (entry === undefined) {
    throw new RangeError(`Code ${code} is not a lakebed entry (1 to 100).`);
  }
  return entry;
}

/**
 * Sale price of a direct item: tier base value times class multiplier (PRD 9.1), rounded half up to
 * whole coins (a class 2 Junk item is 5 x 2.5 = 12.5, so 13 coins).
 */
export function itemSellPrice(item: Pick<DirectItem, 'tier' | 'toolClass'>): number {
  return Math.round(
    TIERS[item.tier].itemBaseValue * forClass(CLASS_VALUE_MULTIPLIER, item.toolClass),
  );
}

/**
 * The value field of an entry's outcome word (PRD 12.4): the sale price of an
 * item, 0 for a container (it is worth nothing until opened), and the penalty
 * of a hazard.
 */
export function entryWordValue(entry: LakebedEntry): number {
  switch (entry.kind) {
    case 'item':
      return itemSellPrice(entry);
    case 'container':
      return 0;
    case 'hazard':
      return forClass(HAZARD_PENALTY_BY_CLASS, entry.toolClass);
  }
}
