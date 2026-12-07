/** Rarity tier index: 0 Junk, 1 Common, 2 Uncommon, 3 Rare, 4 Epic, 5 Legendary. */
export type TierIndex = 0 | 1 | 2 | 3 | 4 | 5;

/** Tool and vehicle class: 1 rope, 2 pickup winch, 3 heavy truck winch, 4 crane. */
export type ToolClass = 1 | 2 | 3 | 4;

/** Upgrade level of a magnet, the cable, or a cargo hold. */
export type Level = 1 | 2 | 3;
export type MagnetLevel = Level;
export type CableLevel = Level;
export type CargoLevel = Level;

/** 1 Village Pond, 2 Forest Lake, 3 City River, 4 Quarry Lake. */
export type LakeId = 1 | 2 | 3 | 4;

/** 0 is Town, 1 to 4 are the lakes. */
export type LocationId = 0 | LakeId;

/** 0 Shore, 1 Mid, 2 Deep. */
export type ZoneId = 0 | 1 | 2;

/** Town character who sells a shop item (PRD 5.4). */
export type Seller = 'merchant' | 'mechanic' | 'fuelAttendant' | 'streetVendor';

export const TIER_INDICES = [0, 1, 2, 3, 4, 5] as const satisfies readonly TierIndex[];
export const TOOL_CLASSES = [1, 2, 3, 4] as const satisfies readonly ToolClass[];
export const MAGNET_LEVELS = [1, 2, 3] as const satisfies readonly Level[];
export const CABLE_LEVELS = [1, 2, 3] as const satisfies readonly CableLevel[];
export const LAKE_IDS = [1, 2, 3, 4] as const satisfies readonly LakeId[];
export const ZONE_IDS = [0, 1, 2] as const satisfies readonly ZoneId[];

export const LAKE = {
  villagePond: 1,
  forestLake: 2,
  cityRiver: 3,
  quarryLake: 4,
} as const satisfies Record<string, LakeId>;

/** Narrows a number read from the chain or from user input to a tool or vehicle class. */
export function isToolClass(value: number): value is ToolClass {
  return (TOOL_CLASSES as readonly number[]).includes(value);
}

export function isLakeId(value: number): value is LakeId {
  return (LAKE_IDS as readonly number[]).includes(value);
}

export function isLocationId(value: number): value is LocationId {
  return value === 0 || isLakeId(value);
}

export function isLevel(value: number): value is Level {
  return (MAGNET_LEVELS as readonly number[]).includes(value);
}

/** One value per tier, indexed by `TierIndex`. */
export type PerTier<T> = readonly [T, T, T, T, T, T];
/** One value per zone, indexed by `ZoneId`. */
export type PerZone<T> = readonly [T, T, T];
/** One value per tool or vehicle class; slot 0 is class 1. Read with `forClass`. */
export type PerClass<T> = readonly [T, T, T, T];
/** One value per lake; slot 0 is lake 1. Read with `forLake`. */
export type PerLake<T> = readonly [T, T, T, T];
/** One value per upgrade level; slot 0 is level 1. Read with `forLevel`. */
export type PerLevel<T> = readonly [T, T, T];

const FOUR_SLOT = { 1: 0, 2: 1, 3: 2, 4: 3 } as const;
const THREE_SLOT = { 1: 0, 2: 1, 3: 2 } as const;

export function forClass<T>(values: PerClass<T>, toolClass: ToolClass): T {
  return values[FOUR_SLOT[toolClass]];
}

export function forLake<T>(values: PerLake<T>, lakeId: LakeId): T {
  return values[FOUR_SLOT[lakeId]];
}

export function forLevel<T>(values: PerLevel<T>, level: Level): T {
  return values[THREE_SLOT[level]];
}
