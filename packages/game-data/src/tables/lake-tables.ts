import {
  CONTAINERS,
  DIRECT_ITEMS,
  HAZARDS,
  entryWordValue,
  type Container,
  type DirectItem,
  type Hazard,
  type LakebedEntry,
} from '../catalog/index.ts';
import {
  LAKE_CLASS_WEIGHTS,
  ROLL_SLOTS,
  WEIGHT_DENOMINATOR,
  ZONE_CATEGORY_WEIGHTS,
  ZONE_TIER_WEIGHTS,
  type CategoryWeights,
} from '../odds.ts';
import { TIER, TIERS } from '../tiers.ts';
import {
  LAKE_IDS,
  TIER_INDICES,
  TOOL_CLASSES,
  ZONE_IDS,
  forClass,
  forLake,
  type LakeId,
  type PerClass,
  type PerLake,
  type PerTier,
  type PerZone,
  type ZoneId,
} from '../types.ts';
import { itemAt } from '../util.ts';
import { ZONES, lakeById } from '../world.ts';
import { apportion, sumFractions, type Fraction } from './apportion.ts';
import { packOutcomeWord } from './outcome-word.ts';

/** Everything a lake zone table is derived from. Tests pass altered copies. */
export interface TableInputs {
  readonly items: readonly DirectItem[];
  readonly hazards: readonly Hazard[];
  readonly containers: readonly Container[];
  readonly zoneCategoryWeights: PerZone<CategoryWeights>;
  readonly zoneTierWeights: PerZone<PerTier<number>>;
  readonly lakeClassWeights: PerLake<PerClass<number>>;
}

export const DEFAULT_TABLE_INPUTS: TableInputs = {
  items: DIRECT_ITEMS,
  hazards: HAZARDS,
  containers: CONTAINERS,
  zoneCategoryWeights: ZONE_CATEGORY_WEIGHTS,
  zoneTierWeights: ZONE_TIER_WEIGHTS,
  lakeClassWeights: LAKE_CLASS_WEIGHTS,
};

export type LakeZoneEntryKind = 'empty' | 'hazard' | 'item' | 'container';

/** One contiguous range of rolls that resolves to the same lakebed content. */
export interface LakeZoneEntry {
  /** Catalog code, 0 for Empty. */
  readonly code: number;
  readonly kind: LakeZoneEntryKind;
  /** First roll of the range. The range ends where the next entry begins. */
  readonly lowerBound: number;
  /** Number of rolls in the range, out of 65,536. */
  readonly slots: number;
  /** Packed outcome word (see `packOutcomeWord`), `0n` for Empty. */
  readonly word: bigint;
}

/**
 * The cumulative table of one lake zone (PRD 8.5). A 16 bit roll selects the
 * entry with the largest lower bound that is not above the roll.
 */
export interface LakeZoneTable {
  readonly lakeId: LakeId;
  readonly zone: ZoneId;
  readonly entries: readonly LakeZoneEntry[];
  /** First roll that is not Empty: `roll >= tMetal` means something is there. */
  readonly tMetal: number;
  /** First Rare roll: `roll >= tValuable` means a Rare or better item or any container. */
  readonly tValuable: number;
  /** First Epic roll: rolls from `tTreasure` up are Epic and Legendary items. */
  readonly tTreasure: number;
}

/** Order of the groups inside the roll range, from roll 0 upward (PRD 8.5). */
const GROUP = {
  empty: 0,
  hazard: 1,
  ordinaryItem: 2,
  rareItem: 3,
  container: 4,
  epicItem: 5,
  legendaryItem: 6,
} as const;

function groupOf(entry: LakebedEntry): number {
  switch (entry.kind) {
    case 'hazard':
      return GROUP.hazard;
    case 'container':
      return GROUP.container;
    case 'item':
      if (entry.tier < TIER.rare) return GROUP.ordinaryItem;
      if (entry.tier === TIER.rare) return GROUP.rareItem;
      return entry.tier === TIER.epic ? GROUP.epicItem : GROUP.legendaryItem;
  }
}

interface Candidate {
  /** Undefined for the Empty entry. */
  readonly entry: LakebedEntry | undefined;
  readonly group: number;
  readonly probability: Fraction;
}

/** Objects that are at home in the lake, or every object when the lake has none of its own. */
function poolFor<T extends { readonly homeLakes: readonly LakeId[] }>(
  candidates: readonly T[],
  lakeId: LakeId,
): readonly T[] {
  const atHome = candidates.filter((candidate) => candidate.homeLakes.includes(lakeId));
  return atHome.length > 0 ? atHome : candidates;
}

export function buildLakeZoneTable(
  inputs: TableInputs,
  lakeId: LakeId,
  zone: ZoneId,
): LakeZoneTable {
  const category = inputs.zoneCategoryWeights[zone];
  const tierWeights = inputs.zoneTierWeights[zone];
  const classWeights = forLake(inputs.lakeClassWeights, lakeId);
  const lakeName = lakeById(lakeId).name;

  const denominator = BigInt(WEIGHT_DENOMINATOR);
  const categoryAndClass = denominator ** 2n;
  const categoryClassAndTier = denominator ** 3n;

  const candidates: Candidate[] = [];
  const addPool = (pool: readonly LakebedEntry[], numerator: number, levels: bigint): void => {
    if (numerator === 0) return;
    for (const entry of pool) {
      candidates.push({
        entry,
        group: groupOf(entry),
        probability: { num: BigInt(numerator), den: levels * BigInt(pool.length) },
      });
    }
  };

  // Numerator of the Empty probability over `categoryAndClass`.
  let emptyNumerator = BigInt(category.empty) * denominator;

  for (const toolClass of TOOL_CLASSES) {
    const classWeight = forClass(classWeights, toolClass);
    if (classWeight === 0) continue;

    const hazards = poolFor(
      inputs.hazards.filter((hazard) => hazard.toolClass === toolClass),
      lakeId,
    );
    if (hazards.length === 0) {
      // No hazard of this class exists anywhere: the slot resolves to Empty.
      emptyNumerator += BigInt(category.hazard * classWeight);
    } else {
      addPool(hazards, category.hazard * classWeight, categoryAndClass);
    }

    const containers = poolFor(
      inputs.containers.filter((container) => container.toolClass === toolClass),
      lakeId,
    );
    if (containers.length === 0 && category.container > 0) {
      throw new Error(
        `${lakeName} gives weight to class ${toolClass}, but no container of class ${toolClass} exists.`,
      );
    }
    addPool(containers, category.container * classWeight, categoryAndClass);

    for (const tier of TIER_INDICES) {
      const tierWeight = tierWeights[tier];
      const items = poolFor(
        inputs.items.filter((item) => item.toolClass === toolClass && item.tier === tier),
        lakeId,
      );
      if (items.length === 0 && category.item * tierWeight > 0) {
        throw new Error(
          `${lakeName} gives weight to class ${toolClass}, but no ${TIERS[tier].name} item of class ${toolClass} exists.`,
        );
      }
      addPool(items, category.item * classWeight * tierWeight, categoryClassAndTier);
    }
  }

  if (emptyNumerator > 0n) {
    candidates.push({
      entry: undefined,
      group: GROUP.empty,
      probability: { num: emptyNumerator, den: categoryAndClass },
    });
  }

  const total = sumFractions(candidates.map((candidate) => candidate.probability));
  if (total.num !== total.den) {
    throw new Error(
      `The odds of ${lakeName} ${ZONES[zone].name} sum to ${total.num}/${total.den} instead of 1. ` +
        `Every weight row must sum to ${WEIGHT_DENOMINATOR}.`,
    );
  }

  candidates.sort((a, b) => a.group - b.group || (a.entry?.code ?? 0) - (b.entry?.code ?? 0));
  const slotCounts = apportion(
    candidates.map((candidate) => candidate.probability),
    ROLL_SLOTS,
    1,
  );

  const entries: LakeZoneEntry[] = [];
  let lowerBound = 0;
  for (const [index, { entry }] of candidates.entries()) {
    const slots = itemAt(slotCounts, index);
    entries.push(
      entry === undefined
        ? { code: 0, kind: 'empty', lowerBound, slots, word: 0n }
        : {
            code: entry.code,
            kind: entry.kind,
            lowerBound,
            slots,
            word: packOutcomeWord({
              code: entry.code,
              grams: entry.grams,
              value: entryWordValue(entry),
            }),
          },
    );
    lowerBound += slots;
  }

  /** Lower bound of the first entry from `group` on, or 65,536 when no such entry exists. */
  const firstRollOf = (group: number): number => {
    const index = candidates.findIndex((candidate) => candidate.group >= group);
    return index === -1 ? ROLL_SLOTS : itemAt(entries, index).lowerBound;
  };

  return {
    lakeId,
    zone,
    entries,
    tMetal: firstRollOf(GROUP.hazard),
    tValuable: firstRollOf(GROUP.rareItem),
    tTreasure: firstRollOf(GROUP.epicItem),
  };
}

const tableCache = new Map<string, LakeZoneTable>();

/** The table of a lake zone built from the shipped data. Built once, then reused. */
export function getLakeZoneTable(lakeId: LakeId, zone: ZoneId): LakeZoneTable {
  const key = `${lakeId}:${zone}`;
  let table = tableCache.get(key);
  if (table === undefined) {
    table = buildLakeZoneTable(DEFAULT_TABLE_INPUTS, lakeId, zone);
    tableCache.set(key, table);
  }
  return table;
}

/** All 12 shipped tables, lake by lake and zone by zone. */
export function lakeZoneTables(): readonly LakeZoneTable[] {
  return LAKE_IDS.flatMap((lakeId) => ZONE_IDS.map((zone) => getLakeZoneTable(lakeId, zone)));
}

/**
 * Plaintext twin of the encrypted select tree (PRD 12.4): a binary search for
 * the entry with the largest lower bound that is not above the roll.
 */
export function lookupInTable(table: LakeZoneTable, roll: number): LakeZoneEntry {
  if (!Number.isInteger(roll) || roll < 0 || roll >= ROLL_SLOTS) {
    throw new RangeError(`Roll ${roll} is outside 0 to ${ROLL_SLOTS - 1}.`);
  }
  let low = 0;
  let high = table.entries.length - 1;
  while (low < high) {
    const middle = Math.floor((low + high + 1) / 2);
    if (roll >= itemAt(table.entries, middle).lowerBound) {
      low = middle;
    } else {
      high = middle - 1;
    }
  }
  return itemAt(table.entries, low);
}

export function lookupPlain(lakeId: LakeId, zone: ZoneId, roll: number): LakeZoneEntry {
  return lookupInTable(getLakeZoneTable(lakeId, zone), roll);
}
