import {
  CODE_RANGES,
  CONTAINER_CONTENTS,
  CONTAINERS,
  CONTENT_BASE_CODE,
  CONTENT_VARIANTS,
  DIRECT_ITEMS,
  HAZARDS,
  LAKEBED_ENTRIES,
  TREASURE_MAP_CODE,
  contentValue,
  entryWordValue,
  itemSellPrice,
} from '../catalog/index.ts';
import { COSMETIC_SLOT_BITS, COSMETIC_SLOTS, COSMETICS } from '../cosmetics.ts';
import { DETECTOR_LEVELS, DETECTOR_SIGNAL } from '../detector.ts';
import { MISSION_DAY_SECONDS, MISSION_REWARD_UNIT_BY_CLASS, MISSIONS } from '../missions.ts';
import {
  COLLECTION_SIZE,
  MUSEUM_CONTAINER_POINTS,
  MUSEUM_HAZARD_POINTS,
  completeCollectionPoints,
  museumEntryPoints,
} from '../museum.ts';
import {
  BEGINNER_CATEGORY_WEIGHTS,
  BEGINNER_LUCK_CASTS,
  BEGINNER_TIER_WEIGHTS,
  LAKE_ZONE_CLASS_WEIGHTS,
  RESIDENT_HOOK_WEIGHT,
  ROLL_SLOTS,
  WEIGHT_DENOMINATOR,
  ZONE_CATEGORY_WEIGHTS,
  ZONE_LIGHT_FAVOUR,
  ZONE_TIER_WEIGHTS,
} from '../odds.ts';
import {
  LIVE_SEASON_SECONDS,
  PLAYER_CAP,
  RECORD_REVEAL_BATCH_MAX,
  SELL_ITEMS_BATCH_MAX,
  SESSION_MAX_SECONDS,
  SHOWCASE_SEASON_SECONDS,
  STARTING_COINS,
} from '../rules.ts';
import {
  BOMB_KIT_PRICE,
  FUEL_PRICE_PER_UNIT,
  MAIN_PROGRESSION,
  SHOP_ITEMS,
  SKU_FAMILY,
} from '../shop.ts';
import { CONTAINER_THRESHOLD_BITS, containerTables } from '../tables/container-tables.ts';
import { lakeTables, type TableSlot } from '../tables/lake-tables.ts';
import { OUTCOME_WORD_LAYOUT } from '../tables/outcome-word.ts';
import { TIERS } from '../tiers.ts';
import {
  CABLE_LEVEL_PRICES,
  CABLE_REACH_CELLS,
  CAST_CYCLE_TARGET_SECONDS,
  CLASS_VALUE_MULTIPLIER,
  MAGNET_CAPACITY_GRAMS,
  MAGNET_LEVEL_PRICES,
  MIN_CAST_INTERVAL_SECONDS,
  STRAIN_ALMOST_FACTOR,
  STRAIN_HEAVY_FACTOR,
} from '../tools.ts';
import type { LakeId } from '../types.ts';
import { CARGO_CAPACITY_GRAMS, CARGO_LEVEL_PRICES, VEHICLES } from '../vehicles.ts';
import {
  CELL_COUNT,
  DRIVE_SECONDS_PER_KM,
  GRID_SIZE,
  LAKES,
  TOW_TIME_FACTOR,
  TOWN,
  TRAVEL_SECONDS_PER_KM,
  ZONES,
  toolMask,
} from '../world.ts';

/** One generated file: a path relative to the output folder and its exact content. */
export interface GeneratedFile {
  readonly path: string;
  readonly content: string;
}

export interface LakeTableEntryJson {
  readonly code: number;
  readonly lowerBound: number;
  readonly slots: number;
  /** Packed outcome word as a lowercase hex string, for example `0x5dc0124f8030`. */
  readonly word: string;
}

export interface LakeTableJson {
  readonly lakeId: LakeId;
  /** The zone (0 Shore, 1 Mid, 2 Deep), or 3 for the lake's beginner table. */
  readonly zone: TableSlot;
  readonly tMetal: number;
  readonly tValuable: number;
  readonly tTreasure: number;
  readonly entries: readonly LakeTableEntryJson[];
}

export interface LakeTablesDocument {
  readonly rollSlots: number;
  readonly wordLayout: typeof OUTCOME_WORD_LAYOUT;
  readonly tables: readonly LakeTableJson[];
}

export interface ContainerTableJson {
  readonly code: number;
  readonly thresholds: readonly number[];
  /** Threshold `i` at bit `thresholdBits * i`, as a lowercase hex string. */
  readonly packedThresholds: string;
}

export interface ContainerTablesDocument {
  readonly thresholdBits: number;
  readonly treasureMapCode: number;
  readonly contentBaseCode: number;
  readonly contentVariantCount: number;
  /** Coin value of a content by tier, Junk to Legendary. The treasure map is worth 0. */
  readonly contentValues: readonly number[];
  readonly containers: readonly ContainerTableJson[];
}

const hex = (value: bigint): string => `0x${value.toString(16)}`;

function buildLakeTablesDocument(): LakeTablesDocument {
  return {
    rollSlots: ROLL_SLOTS,
    wordLayout: OUTCOME_WORD_LAYOUT,
    tables: lakeTables().map((table) => ({
      lakeId: table.lakeId,
      zone: table.slot,
      tMetal: table.tMetal,
      tValuable: table.tValuable,
      tTreasure: table.tTreasure,
      entries: table.entries.map((entry) => ({
        code: entry.code,
        lowerBound: entry.lowerBound,
        slots: entry.slots,
        word: hex(entry.word),
      })),
    })),
  };
}

function buildContainerTablesDocument(): ContainerTablesDocument {
  return {
    thresholdBits: CONTAINER_THRESHOLD_BITS,
    treasureMapCode: TREASURE_MAP_CODE,
    contentBaseCode: CONTENT_BASE_CODE,
    contentVariantCount: CONTENT_VARIANTS.length,
    contentValues: TIERS.map((tier) => tier.contentValue),
    containers: containerTables().map((table) => ({
      code: table.code,
      thresholds: table.thresholds,
      packedThresholds: hex(table.packedThresholds),
    })),
  };
}

function buildCatalogDocument() {
  return {
    codeRanges: CODE_RANGES,
    tiers: TIERS,
    items: DIRECT_ITEMS.map((item) => ({ ...item, sellPrice: itemSellPrice(item) })),
    containers: CONTAINERS,
    hazards: HAZARDS.map((hazard) => ({ ...hazard, penalty: entryWordValue(hazard) })),
    contents: CONTAINER_CONTENTS.map((content) => ({
      ...content,
      value: contentValue(content.code),
    })),
    tools: {
      magnetCapacityGrams: MAGNET_CAPACITY_GRAMS,
      magnetLevelPrices: MAGNET_LEVEL_PRICES,
      cableLevelPrices: CABLE_LEVEL_PRICES,
      cableReachCells: CABLE_REACH_CELLS,
      minCastIntervalSeconds: MIN_CAST_INTERVAL_SECONDS,
      castCycleTargetSeconds: CAST_CYCLE_TARGET_SECONDS,
      classValueMultiplier: CLASS_VALUE_MULTIPLIER,
      strainAlmostFactor: STRAIN_ALMOST_FACTOR,
      strainHeavyFactor: STRAIN_HEAVY_FACTOR,
    },
    vehicles: VEHICLES,
    cargo: {
      capacityGrams: CARGO_CAPACITY_GRAMS,
      levelPrices: CARGO_LEVEL_PRICES,
    },
    world: {
      gridSize: GRID_SIZE,
      cellCount: CELL_COUNT,
      travelSecondsPerKm: TRAVEL_SECONDS_PER_KM,
      driveSecondsPerKm: DRIVE_SECONDS_PER_KM,
      towTimeFactor: TOW_TIME_FACTOR,
      zones: ZONES,
      locations: [
        { ...TOWN, toolMask: 0 },
        ...LAKES.map((lake) => ({ ...lake, toolMask: toolMask(lake.id) })),
      ],
    },
    odds: {
      weightDenominator: WEIGHT_DENOMINATOR,
      rollSlots: ROLL_SLOTS,
      residentHookWeight: RESIDENT_HOOK_WEIGHT,
      zoneCategoryWeights: ZONE_CATEGORY_WEIGHTS,
      zoneTierWeights: ZONE_TIER_WEIGHTS,
      lakeZoneClassWeights: LAKE_ZONE_CLASS_WEIGHTS,
      zoneLightFavour: ZONE_LIGHT_FAVOUR,
      beginnerLuckCasts: BEGINNER_LUCK_CASTS,
      beginnerCategoryWeights: BEGINNER_CATEGORY_WEIGHTS,
      beginnerTierWeights: BEGINNER_TIER_WEIGHTS,
    },
    shop: {
      skuFamilies: SKU_FAMILY,
      items: SHOP_ITEMS,
      mainProgression: MAIN_PROGRESSION,
      bombKitPrice: BOMB_KIT_PRICE,
      fuelPricePerUnit: FUEL_PRICE_PER_UNIT,
    },
    detector: {
      levels: DETECTOR_LEVELS,
      signals: DETECTOR_SIGNAL,
    },
    missions: {
      daySeconds: MISSION_DAY_SECONDS,
      rewardUnitByClass: MISSION_REWARD_UNIT_BY_CLASS,
      missions: MISSIONS,
    },
    museum: {
      containerPoints: MUSEUM_CONTAINER_POINTS,
      hazardPoints: MUSEUM_HAZARD_POINTS,
      collectionSize: COLLECTION_SIZE,
      completeCollectionPoints: completeCollectionPoints(),
      entryPoints: [...LAKEBED_ENTRIES, ...CONTAINER_CONTENTS].map((entry) => ({
        code: entry.code,
        points: museumEntryPoints(entry.code),
      })),
    },
    cosmetics: {
      slotBits: COSMETIC_SLOT_BITS,
      slots: COSMETIC_SLOTS,
      cosmetics: COSMETICS,
    },
    rules: {
      startingCoins: STARTING_COINS,
      playerCap: PLAYER_CAP,
      sessionMaxSeconds: SESSION_MAX_SECONDS,
      recordRevealBatchMax: RECORD_REVEAL_BATCH_MAX,
      sellItemsBatchMax: SELL_ITEMS_BATCH_MAX,
      liveSeasonSeconds: LIVE_SEASON_SECONDS,
      showcaseSeasonSeconds: SHOWCASE_SEASON_SECONDS,
    },
  };
}

export type CatalogDocument = ReturnType<typeof buildCatalogDocument>;

/** Two space indent, LF line endings, one trailing newline: the same bytes on every system. */
function serialize(document: unknown): string {
  return `${JSON.stringify(document, null, 2)}\n`;
}

/**
 * The generated JSON files. Pure and deterministic: the same game data always
 * yields the same bytes, whatever the operating system.
 */
export function buildGeneratedFiles(): readonly GeneratedFile[] {
  return [
    { path: 'lake-tables.json', content: serialize(buildLakeTablesDocument()) },
    { path: 'container-tables.json', content: serialize(buildContainerTablesDocument()) },
    { path: 'catalog.json', content: serialize(buildCatalogDocument()) },
  ];
}
