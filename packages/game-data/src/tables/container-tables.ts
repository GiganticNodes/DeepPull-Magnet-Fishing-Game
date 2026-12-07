import {
  CONTAINERS,
  CONTAINER_CONTENTS,
  CONTENT_VARIANTS,
  TREASURE_MAP_CODE,
  contentCode,
  contentValue,
  type Container,
} from '../catalog/index.ts';
import { WEIGHT_DENOMINATOR } from '../odds.ts';
import { TIER_INDICES, type PerTier, type TierIndex } from '../types.ts';
import { itemAt } from '../util.ts';

/** Bits of one packed threshold. A threshold reaches 256, so it needs 9 bits (PRD 12.4). */
export const CONTAINER_THRESHOLD_BITS = 9;

/** Number of values of the 8 bit tier roll. */
const TIER_ROLL_VALUES = 256;

/**
 * Cumulative tier weights of a container: threshold `i` is the weight of tiers
 * 0 to `i`. The sixth threshold would always be 256 and is left out.
 */
export type ContainerThresholds = readonly [number, number, number, number, number];

export interface ContainerTable {
  readonly code: number;
  readonly thresholds: ContainerThresholds;
  /** Threshold `i` at bit `9 * i`: one constant the contract selects and unpacks. */
  readonly packedThresholds: bigint;
}

export function packContainerThresholds(thresholds: ContainerThresholds): bigint {
  let packed = 0n;
  for (const [index, threshold] of thresholds.entries()) {
    if (
      !Number.isInteger(threshold) ||
      threshold < 0 ||
      threshold >= 2 ** CONTAINER_THRESHOLD_BITS
    ) {
      throw new RangeError(
        `Container threshold ${threshold} does not fit ${CONTAINER_THRESHOLD_BITS} unsigned bits.`,
      );
    }
    packed |= BigInt(threshold) << BigInt(index * CONTAINER_THRESHOLD_BITS);
  }
  return packed;
}

export function unpackContainerThresholds(packed: bigint): ContainerThresholds {
  const mask = (1n << BigInt(CONTAINER_THRESHOLD_BITS)) - 1n;
  const read = (index: number): number =>
    Number((packed >> BigInt(index * CONTAINER_THRESHOLD_BITS)) & mask);
  return [read(0), read(1), read(2), read(3), read(4)];
}

export function buildContainerTable(container: Container): ContainerTable {
  const [junk, common, uncommon, rare, epic] = container.tierWeights;
  const thresholds: ContainerThresholds = [
    junk,
    junk + common,
    junk + common + uncommon,
    junk + common + uncommon + rare,
    junk + common + uncommon + rare + epic,
  ];
  return {
    code: container.code,
    thresholds,
    packedThresholds: packContainerThresholds(thresholds),
  };
}

let cachedTables: readonly ContainerTable[] | undefined;

/** The tables of the nine shipped containers in code order. Built once, then reused. */
export function containerTables(): readonly ContainerTable[] {
  cachedTables ??= CONTAINERS.map(buildContainerTable);
  return cachedTables;
}

export function containerTableByCode(code: number): ContainerTable {
  const table = containerTables().find((candidate) => candidate.code === code);
  if (table === undefined) {
    throw new RangeError(`Code ${code} is not a container (49 to 57).`);
  }
  return table;
}

/**
 * Content tier for an 8 bit tier roll: the number of thresholds the roll has
 * reached. This is the plaintext twin of the encrypted comparison in
 * `openContainer` (PRD 8.6).
 */
export function containerTierForRoll(table: ContainerTable, tierRoll: number): TierIndex {
  if (!Number.isInteger(tierRoll) || tierRoll < 0 || tierRoll >= TIER_ROLL_VALUES) {
    throw new RangeError(`Tier roll ${tierRoll} is outside 0 to ${TIER_ROLL_VALUES - 1}.`);
  }
  const reached = table.thresholds.filter((threshold) => tierRoll >= threshold).length;
  return itemAt(TIER_INDICES, reached);
}

/** Sums `weigh(tier, variant)` over all contents, weighted by the chance of each content. */
function averageOverContents(
  tierWeights: PerTier<number>,
  weigh: (tier: TierIndex, variant: (typeof CONTENT_VARIANTS)[number]) => number,
): number {
  let total = 0;
  for (const tier of TIER_INDICES) {
    for (const variant of CONTENT_VARIANTS) {
      total += tierWeights[tier] * weigh(tier, variant);
    }
  }
  return total / (WEIGHT_DENOMINATOR * CONTENT_VARIANTS.length);
}

/** Average coins an opened container adds, counting the Torn Treasure Map as 0 (PRD 10.3). */
export function containerExpectedCoins(container: Pick<Container, 'tierWeights'>): number {
  return averageOverContents(container.tierWeights, (tier, variant) =>
    contentValue(contentCode(tier, variant)),
  );
}

/** Chance between 0 and 1 that an opened container holds the Torn Treasure Map (PRD 10.3). */
export function containerMapChance(container: Pick<Container, 'tierWeights'>): number {
  return averageOverContents(container.tierWeights, (tier, variant) =>
    contentCode(tier, variant) === TREASURE_MAP_CODE ? 1 : 0,
  );
}

/** One entry of the content value lookup: every content code from `lowerBound` on sells for `value`. */
export interface ContentValueEntry {
  readonly lowerBound: number;
  readonly value: number;
}

let cachedContentValues: readonly ContentValueEntry[] | undefined;

/**
 * The coins an opened record adds to its sale, keyed by its content code (PRD 8.7, ADR 0019).
 * Entry 0 starts at code 0, which every record that holds no content carries, and is worth
 * nothing; a new entry starts wherever the value changes, so the Torn Treasure Map gets an entry
 * of its own worth nothing. `sellItems` looks the value up with the select tree of PRD 12.4.
 */
export function contentValueTable(): readonly ContentValueEntry[] {
  if (cachedContentValues === undefined) {
    const entries: ContentValueEntry[] = [{ lowerBound: 0, value: 0 }];
    const sorted = [...CONTAINER_CONTENTS].sort((a, b) => a.code - b.code);
    for (const content of sorted) {
      const value = contentValue(content.code);
      if (value !== entries.at(-1)?.value) entries.push({ lowerBound: content.code, value });
    }
    cachedContentValues = entries;
  }
  return cachedContentValues;
}

/** Plaintext twin of the encrypted content value lookup: 0 for code 0 and for the map. */
export function contentValueOfCode(code: number): number {
  let value = 0;
  for (const entry of contentValueTable()) {
    if (code >= entry.lowerBound) value = entry.value;
  }
  return value;
}
