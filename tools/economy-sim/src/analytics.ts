import {
  CAST_CYCLE_TARGET_SECONDS,
  CELL_COOLDOWN_SECONDS,
  CELL_COUNT,
  ROLL_SLOTS,
  ZONE_IDS,
  ZONES,
  cellZone,
  containerExpectedCoins,
  entryWordValue,
  forClass,
  getLakeZoneTable,
  itemSellPrice,
  lakebedEntryByCode,
  type CableLevel,
  type LakeId,
  type LakebedEntry,
  type MagnetLevel,
  type PerZone,
  type ToolClass,
  type ZoneId,
} from '@deeppull/game-data';

/** What one cast on a fresh cell does on average, before cargo limits (PRD 9.3). */
export interface CastOutcome {
  readonly empty: number;
  /** The cell holds something the tool cannot lift, hazards included. */
  readonly stuck: number;
  readonly hazard: number;
  readonly caught: number;
  /**
   * Expected coins of the cast: an item at its sale price, a container at its
   * expected content value, a hazard at minus its penalty.
   */
  readonly coins: number;
  /** Expected grams the cast adds to the cargo. Hazards add none. */
  readonly cargoGrams: number;
  /** Chance that the cell is valuable: a Rare or better item or any container. */
  readonly valuableChance: number;
  /** The part of `coins` that comes from valuable cells. */
  readonly valuableCoins: number;
}

/** Coins a lifted lakebed entry is worth to the player on average. */
export function expectedCoins(entry: LakebedEntry): number {
  switch (entry.kind) {
    case 'item':
      return itemSellPrice(entry);
    case 'container':
      return containerExpectedCoins(entry);
    case 'hazard':
      return -entryWordValue(entry);
  }
}

const outcomeCache = new Map<string, CastOutcome>();

/** Exact expectations for one cast, read from the generated lake zone table. */
export function castOutcome(lakeId: LakeId, zone: ZoneId, capacityGrams: number): CastOutcome {
  const key = `${lakeId}:${zone}:${capacityGrams}`;
  const cached = outcomeCache.get(key);
  if (cached !== undefined) return cached;

  const table = getLakeZoneTable(lakeId, zone);
  let empty = 0;
  let stuck = 0;
  let hazard = 0;
  let caught = 0;
  let coins = 0;
  let cargoGrams = 0;
  let valuableChance = 0;
  let valuableCoins = 0;

  for (const tableEntry of table.entries) {
    const chance = tableEntry.slots / ROLL_SLOTS;
    if (tableEntry.kind === 'empty') {
      empty += chance;
      continue;
    }
    const entry = lakebedEntryByCode(tableEntry.code);
    const valuable = tableEntry.lowerBound >= table.tValuable;
    if (valuable) valuableChance += chance;
    if (entry.grams > capacityGrams) {
      stuck += chance;
      continue;
    }
    const worth = chance * expectedCoins(entry);
    coins += worth;
    if (valuable) valuableCoins += worth;
    if (entry.kind === 'hazard') {
      hazard += chance;
    } else {
      caught += chance;
      cargoGrams += chance * entry.grams;
    }
  }

  const outcome: CastOutcome = {
    empty,
    stuck,
    hazard,
    caught,
    coins,
    cargoGrams,
    valuableChance,
    valuableCoins,
  };
  outcomeCache.set(key, outcome);
  return outcome;
}

function cellsOfZone(zone: ZoneId): readonly number[] {
  const cells: number[] = [];
  for (let cell = 0; cell < CELL_COUNT; cell += 1) {
    if (cellZone(cell) === zone) cells.push(cell);
  }
  return cells;
}

/** Cell indexes of each zone in ascending order. */
export const ZONE_CELLS: PerZone<readonly number[]> = [
  cellsOfZone(0),
  cellsOfZone(1),
  cellsOfZone(2),
];

/** Zones the cable reaches, from the shore outward. */
export function reachableZones(cableLevel: CableLevel): readonly ZoneId[] {
  return ZONE_IDS.filter((zone) => ZONES[zone].cableLevel <= cableLevel);
}

/** The reachable zones, the one with the highest expected coins per cast first. */
export function zonesByValue(
  lakeId: LakeId,
  cableLevel: CableLevel,
  capacityGrams: number,
): readonly ZoneId[] {
  return [...reachableZones(cableLevel)].sort(
    (a, b) =>
      castOutcome(lakeId, b, capacityGrams).coins - castOutcome(lakeId, a, capacityGrams).coins,
  );
}

export interface FishingBlend {
  readonly coinsPerMinute: number;
  readonly gramsPerMinute: number;
}

/**
 * Steady state fishing at a lake: the player casts as fast as the tool allows
 * and works the zones in value order. Because of the cell cooldown a zone
 * supplies only `cells / cooldown` casts per minute, so the best zone runs out
 * and the rest of the casts go to the next one.
 */
export function fishingBlend(
  lakeId: LakeId,
  toolClass: ToolClass,
  capacityGrams: number,
  cableLevel: CableLevel,
): FishingBlend {
  let castsLeft = 60 / forClass(CAST_CYCLE_TARGET_SECONDS, toolClass);
  let coinsPerMinute = 0;
  let gramsPerMinute = 0;
  for (const zone of zonesByValue(lakeId, cableLevel, capacityGrams)) {
    const supply = ZONE_CELLS[zone].length / (CELL_COOLDOWN_SECONDS / 60);
    const casts = Math.min(castsLeft, supply);
    const outcome = castOutcome(lakeId, zone, capacityGrams);
    coinsPerMinute += casts * outcome.coins;
    gramsPerMinute += casts * outcome.cargoGrams;
    castsLeft -= casts;
  }
  return { coinsPerMinute, gramsPerMinute };
}

/** What a round trip from Town to a lake costs besides the fishing itself. */
export interface RoundTrip {
  /** Seconds on the road there and back, plus the time spent in Town. */
  readonly tripSeconds: number;
  /** Coins the fuel of the round trip costs. */
  readonly fuelCoins: number;
  /** Grams the cargo hold of the vehicle takes. */
  readonly cargoCapacityGrams: number;
  /** A fishing session is rated as at most this many minutes long. */
  readonly maxFillMinutes: number;
}

/**
 * Estimated net coins per minute of one round trip: drive to the lake, fish until the hold is
 * full (or for at most `maxFillMinutes`), drive back, and sell. The simulated player and the
 * demo bot choose their lake with it.
 */
export function roundTripRate(
  lakeId: LakeId,
  toolClass: ToolClass,
  capacityGrams: number,
  cableLevel: CableLevel,
  trip: RoundTrip,
): number {
  const blend = fishingBlend(lakeId, toolClass, capacityGrams, cableLevel);
  const fillMinutes = Math.min(
    blend.gramsPerMinute > 0
      ? trip.cargoCapacityGrams / blend.gramsPerMinute
      : Number.POSITIVE_INFINITY,
    trip.maxFillMinutes,
  );
  const tripMinutes = trip.tripSeconds / 60;
  return (blend.coinsPerMinute * fillMinutes - trip.fuelCoins) / (fillMinutes + tripMinutes);
}

/** Coins per minute while fishing, before travel, selling, and fuel. */
export function fishingIncomePerMinute(
  lakeId: LakeId,
  toolClass: ToolClass,
  capacityGrams: number,
  cableLevel: CableLevel,
): number {
  return fishingBlend(lakeId, toolClass, capacityGrams, cableLevel).coinsPerMinute;
}

/** One row of the per cast table of PRD section 9.3. */
export interface Stage {
  readonly label: string;
  readonly lakeId: LakeId;
  readonly zone: ZoneId;
  readonly toolClass: ToolClass;
  readonly level: MagnetLevel;
}

/** The stages PRD section 9.3 lists, in its order. */
export const PRD_STAGES: readonly Stage[] = [
  { label: 'Start, rope level 1', lakeId: 1, zone: 0, toolClass: 1, level: 1 },
  { label: 'Rope level 3', lakeId: 1, zone: 1, toolClass: 1, level: 3 },
  { label: 'Pickup level 3', lakeId: 2, zone: 2, toolClass: 2, level: 3 },
  { label: 'Pickup level 3', lakeId: 3, zone: 2, toolClass: 2, level: 3 },
  { label: 'Heavy truck level 3', lakeId: 3, zone: 2, toolClass: 3, level: 3 },
  { label: 'Crane level 1', lakeId: 4, zone: 2, toolClass: 4, level: 1 },
  { label: 'Crane level 3', lakeId: 4, zone: 2, toolClass: 4, level: 3 },
];
