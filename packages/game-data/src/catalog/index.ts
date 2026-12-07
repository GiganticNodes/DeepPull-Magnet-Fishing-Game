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
 * Stable code ranges (PRD 10). The contract classifies an encrypted code with
 * these bounds: `code >= 58` is a hazard, 49 to 57 is a container.
 */
export const CODE_RANGES = {
  item: { first: 1, last: 48 },
  rareOrBetterItem: { first: 34, last: 48 },
  container: { first: 49, last: 57 },
  hazard: { first: 58, last: 61 },
  content: { first: 101, last: 124 },
} as const;

/** Anything a lakebed cell can hold. */
export type LakebedEntry = DirectItem | Container | Hazard;

/** All 61 lakebed entries in ascending code order. */
export const LAKEBED_ENTRIES: readonly LakebedEntry[] = [
  ...DIRECT_ITEMS,
  ...CONTAINERS,
  ...HAZARDS,
];

const ENTRY_BY_CODE = new Map(LAKEBED_ENTRIES.map((entry) => [entry.code, entry]));

export function lakebedEntryByCode(code: number): LakebedEntry {
  const entry = ENTRY_BY_CODE.get(code);
  if (entry === undefined) {
    throw new RangeError(`Code ${code} is not a lakebed entry (1 to 61).`);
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
