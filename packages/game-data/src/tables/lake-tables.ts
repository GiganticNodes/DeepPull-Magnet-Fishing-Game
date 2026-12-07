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
  BEGINNER_CATEGORY_WEIGHTS,
  BEGINNER_TIER_WEIGHTS,
  LAKE_ZONE_CLASS_WEIGHTS,
  ROLL_SLOTS,
  WEIGHT_DENOMINATOR,
  ZONE_CATEGORY_WEIGHTS,
  ZONE_LIGHT_FAVOUR,
  ZONE_TIER_WEIGHTS,
  type CategoryWeights,
} from '../odds.ts';
import { TIER, TIERS } from '../tiers.ts';
import { MAGNET_CAPACITY_GRAMS } from '../tools.ts';
import {
  LAKE_IDS,
  TIER_INDICES,
  TOOL_CLASSES,
  ZONE_IDS,
  forClass,
  forLake,
  forLevel,
  type LakeId,
  type PerClass,
  type PerLake,
  type PerLevel,
  type PerTier,
  type PerZone,
  type ToolClass,
  type ZoneId,
} from '../types.ts';
import { itemAt } from '../util.ts';
import { ZONES, lakeById } from '../world.ts';
import { apportion, sumFractions, type Fraction } from './apportion.ts';
import { packOutcomeWord } from './outcome-word.ts';

/**
 * Slot of a lake's beginner table next to its three zone tables (zones 0 to 2). The contract
 * stores and looks up the beginner table under this number (PRD 8.4, ADR 0017).
 */
export const BEGINNER_TABLE = 3;

/** A table of a lake: one of its three zones, or its beginner table. */
export type TableSlot = ZoneId | typeof BEGINNER_TABLE;

/** The four tables of every lake, in the order the contract stores them. */
export const TABLE_SLOTS = [0, 1, 2, BEGINNER_TABLE] as const satisfies readonly TableSlot[];

/** Everything a lake table is derived from. Tests pass altered copies. */
export interface TableInputs {
  readonly items: readonly DirectItem[];
  readonly hazards: readonly Hazard[];
  readonly containers: readonly Container[];
  readonly zoneCategoryWeights: PerZone<CategoryWeights>;
  readonly zoneTierWeights: PerZone<PerTier<number>>;
  /** Class of an object by lake and zone: heavy things lie deeper (PRD 8.5). */
  readonly lakeZoneClassWeights: PerLake<PerZone<PerClass<number>>>;
  /** Weight of a light entry inside its pool, against 1 for a heavier one, by zone. */
  readonly zoneLightFavour: PerZone<number>;
  /** Lifting capacity per class and magnet level; level 1 decides what counts as light. */
  readonly magnetCapacityGrams: PerClass<PerLevel<number>>;
  readonly beginnerCategoryWeights: CategoryWeights;
  readonly beginnerTierWeights: PerTier<number>;
}

export const DEFAULT_TABLE_INPUTS: TableInputs = {
  items: DIRECT_ITEMS,
  hazards: HAZARDS,
  containers: CONTAINERS,
  zoneCategoryWeights: ZONE_CATEGORY_WEIGHTS,
  zoneTierWeights: ZONE_TIER_WEIGHTS,
  lakeZoneClassWeights: LAKE_ZONE_CLASS_WEIGHTS,
  zoneLightFavour: ZONE_LIGHT_FAVOUR,
  magnetCapacityGrams: MAGNET_CAPACITY_GRAMS,
  beginnerCategoryWeights: BEGINNER_CATEGORY_WEIGHTS,
  beginnerTierWeights: BEGINNER_TIER_WEIGHTS,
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
 * A cumulative roll table (PRD 8.5). A 16 bit roll selects the entry with the largest lower
 * bound that is not above the roll.
 */
export interface RollTable {
  readonly lakeId: LakeId;
  /** The zone (0 to 2), or `BEGINNER_TABLE`. */
  readonly slot: TableSlot;
  readonly entries: readonly LakeZoneEntry[];
  /** First roll that is not Empty: `roll >= tMetal` means something is there. */
  readonly tMetal: number;
  /** First Rare roll: `roll >= tValuable` means a Rare or better item or any container. */
  readonly tValuable: number;
  /** First Epic roll: rolls from `tTreasure` up are Epic and Legendary items. */
  readonly tTreasure: number;
}

/** The table of one lake zone, the one a cell roll is read with. */
export interface LakeZoneTable extends RollTable {
  readonly zone: ZoneId;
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

/** What the level 1 magnet of a class lifts: the line between light and heavy (PRD 8.5). */
export function lightLimitGrams(
  toolClass: ToolClass,
  capacity: PerClass<PerLevel<number>> = MAGNET_CAPACITY_GRAMS,
): number {
  return forLevel(forClass(capacity, toolClass), 1);
}

/** Collects the candidates of one table, then sorts and apportions them. */
class TableBuilder {
  private readonly candidates: Candidate[] = [];

  /**
   * Splits `numerator / levels` over a pool. Every entry weighs 1, or `favour` when its class's
   * level 1 magnet lifts it, so a zone can lean on what a beginner's magnet brings up.
   */
  addPool(
    pool: readonly LakebedEntry[],
    numerator: bigint,
    levels: bigint,
    favour: number,
    limit: (toolClass: ToolClass) => number,
  ): void {
    if (numerator === 0n || pool.length === 0) return;
    const weights = pool.map((entry) => BigInt(entry.grams <= limit(entry.toolClass) ? favour : 1));
    const total = weights.reduce((sum, weight) => sum + weight, 0n);
    for (const [index, entry] of pool.entries()) {
      this.candidates.push({
        entry,
        group: groupOf(entry),
        probability: { num: numerator * itemAt(weights, index), den: levels * total },
      });
    }
  }

  addEmpty(probability: Fraction): void {
    if (probability.num === 0n) return;
    this.candidates.push({ entry: undefined, group: GROUP.empty, probability });
  }

  build(lakeId: LakeId, slot: TableSlot, name: string): RollTable {
    const { candidates } = this;
    const total = sumFractions(candidates.map((candidate) => candidate.probability));
    if (total.num !== total.den) {
      throw new Error(
        `The odds of ${name} sum to ${total.num}/${total.den} instead of 1. ` +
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
      slot,
      entries,
      tMetal: firstRollOf(GROUP.hazard),
      tValuable: firstRollOf(GROUP.rareItem),
      tTreasure: firstRollOf(GROUP.epicItem),
    };
  }
}

/**
 * The table of a lake zone (PRD 8.5): category by zone, class by lake and zone, tier by zone.
 * Inside a (lake, class, tier) item pool and a (lake, class) container pool, an object that its
 * class's level 1 magnet lifts weighs `zoneLightFavour[zone]` against 1 for a heavier one; hazards
 * are split evenly.
 */
export function buildLakeZoneTable(
  inputs: TableInputs,
  lakeId: LakeId,
  zone: ZoneId,
): LakeZoneTable {
  const category = inputs.zoneCategoryWeights[zone];
  const tierWeights = inputs.zoneTierWeights[zone];
  const classWeights = forLake(inputs.lakeZoneClassWeights, lakeId)[zone];
  const favour = inputs.zoneLightFavour[zone];
  const limit = (toolClass: ToolClass): number =>
    lightLimitGrams(toolClass, inputs.magnetCapacityGrams);
  const lakeName = lakeById(lakeId).name;

  const denominator = BigInt(WEIGHT_DENOMINATOR);
  const categoryAndClass = denominator ** 2n;
  const categoryClassAndTier = denominator ** 3n;
  const builder = new TableBuilder();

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
      builder.addPool(hazards, BigInt(category.hazard * classWeight), categoryAndClass, 1, limit);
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
    builder.addPool(
      containers,
      BigInt(category.container * classWeight),
      categoryAndClass,
      favour,
      limit,
    );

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
      builder.addPool(
        items,
        BigInt(category.item * classWeight * tierWeight),
        categoryClassAndTier,
        favour,
        limit,
      );
    }
  }

  builder.addEmpty({ num: emptyNumerator, den: categoryAndClass });
  return { ...builder.build(lakeId, zone, `${lakeName} ${ZONES[zone].name}`), zone };
}

/**
 * The beginner table of a lake (PRD 8.4, ADR 0017): what the first casts of a player meet. Only
 * class 1 items and containers that the rope magnet lifts at level 1, from the lake's own pool
 * (the light objects of every lake when the lake has none of a tier), with the beginner category
 * and tier weights. A beginner table holds no hazard; it holds Empty only if its weights say so.
 */
export function buildBeginnerTable(inputs: TableInputs, lakeId: LakeId): RollTable {
  const category = inputs.beginnerCategoryWeights;
  const lakeName = lakeById(lakeId).name;
  const limit = lightLimitGrams(1, inputs.magnetCapacityGrams);
  if (category.hazard !== 0) {
    throw new Error(`The beginner table of ${lakeName} cannot hold hazards.`);
  }

  const denominator = BigInt(WEIGHT_DENOMINATOR);
  const builder = new TableBuilder();
  const light = <T extends LakebedEntry>(entries: readonly T[]): readonly T[] =>
    entries.filter((entry) => entry.toolClass === 1 && entry.grams <= limit);

  const containers = poolFor(light(inputs.containers), lakeId);
  if (containers.length === 0 && category.container > 0) {
    throw new Error(`No class 1 container of at most ${limit} g exists for the beginner table.`);
  }
  builder.addPool(containers, BigInt(category.container), denominator, 1, () => limit);

  for (const tier of TIER_INDICES) {
    const tierWeight = inputs.beginnerTierWeights[tier];
    const items = poolFor(
      light(inputs.items).filter((item) => item.tier === tier),
      lakeId,
    );
    if (items.length === 0 && category.item * tierWeight > 0) {
      throw new Error(
        `The beginner table of ${lakeName} needs a ${TIERS[tier].name} class 1 item of at most ${limit} g.`,
      );
    }
    builder.addPool(items, BigInt(category.item * tierWeight), denominator ** 2n, 1, () => limit);
  }

  builder.addEmpty({ num: BigInt(category.empty), den: denominator });
  return builder.build(lakeId, BEGINNER_TABLE, `the beginner table of ${lakeName}`);
}

const zoneTableCache = new Map<string, LakeZoneTable>();
const beginnerTableCache = new Map<LakeId, RollTable>();

/** The table of a lake zone built from the shipped data. Built once, then reused. */
export function getLakeZoneTable(lakeId: LakeId, zone: ZoneId): LakeZoneTable {
  const key = `${lakeId}:${zone}`;
  let table = zoneTableCache.get(key);
  if (table === undefined) {
    table = buildLakeZoneTable(DEFAULT_TABLE_INPUTS, lakeId, zone);
    zoneTableCache.set(key, table);
  }
  return table;
}

/** The beginner table of a lake built from the shipped data. Built once, then reused. */
export function getBeginnerTable(lakeId: LakeId): RollTable {
  let table = beginnerTableCache.get(lakeId);
  if (table === undefined) {
    table = buildBeginnerTable(DEFAULT_TABLE_INPUTS, lakeId);
    beginnerTableCache.set(lakeId, table);
  }
  return table;
}

/** A table of a lake built from the shipped data: a zone table or the beginner table. */
export function getLakeTable(lakeId: LakeId, slot: TableSlot): RollTable {
  return slot === BEGINNER_TABLE ? getBeginnerTable(lakeId) : getLakeZoneTable(lakeId, slot);
}

/** All 12 shipped zone tables, lake by lake and zone by zone. */
export function lakeZoneTables(): readonly LakeZoneTable[] {
  return LAKE_IDS.flatMap((lakeId) => ZONE_IDS.map((zone) => getLakeZoneTable(lakeId, zone)));
}

/** All 16 shipped tables, lake by lake: the three zones, then the beginner table. */
export function lakeTables(): readonly RollTable[] {
  return LAKE_IDS.flatMap((lakeId) => TABLE_SLOTS.map((slot) => getLakeTable(lakeId, slot)));
}

/**
 * Plaintext twin of the encrypted select tree (PRD 12.4): a binary search for
 * the entry with the largest lower bound that is not above the roll.
 */
export function lookupInTable(table: Pick<RollTable, 'entries'>, roll: number): LakeZoneEntry {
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

/** The entry a roll selects in a table of a lake: a zone (0 to 2) or `BEGINNER_TABLE`. */
export function lookupPlain(lakeId: LakeId, slot: TableSlot, roll: number): LakeZoneEntry {
  return lookupInTable(getLakeTable(lakeId, slot), roll);
}
