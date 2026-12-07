import {
  BOMB_KIT_SKU,
  CABLE_REACH_CELLS,
  DETECTOR_LEVELS,
  LAKE_CELL_METERS,
  TOOL_CLASSES,
  cableSku,
  cargoCapacityGrams,
  cargoSku,
  detectorSku,
  forLevel,
  isLevel,
  magnetCapacityGrams,
  magnetSku,
  shopItemBySku,
  vehicleByClass,
  vehicleSku,
  type DetectorLevel,
  type Level,
  type ToolClass,
} from '@deeppull/game-data';

import { formatCoins } from '../lib/format.ts';

/**
 * The equipment of a player at a glance (the Gear page of the inventory): what is owned, at which
 * level, what it does, and what the next level costs at the Workshop. Everything here is read
 * from the public profile and `@deeppull/game-data`; nothing confidential goes in or comes out.
 */

/** The public facts of a profile the gear depends on (`getPlayer`). */
export interface GearProfile {
  /** The vehicle the player uses now, 1 to 4. */
  readonly vehicleClass: number;
  /** Magnet level per class, 0 when the vehicle of that class is not owned. */
  readonly magnetLevel: readonly number[];
  /** Cargo level per vehicle. */
  readonly cargoLevel: readonly number[];
  readonly cableLevel: number;
  /** 0 when no detector is owned. */
  readonly detectorLevel: number;
  readonly bombKit: boolean;
}

/** The next purchase of a line at the Workshop, or `max` when its last level is owned. */
export type NextUpgrade =
  | {
      readonly kind: 'buy';
      readonly sku: number;
      /** What it is called at the Workshop: `Pickup`, `Pinpointer`. */
      readonly name: string;
      readonly price: number;
    }
  | { readonly kind: 'max' };

export interface VehicleGear {
  readonly vehicleClass: ToolClass;
  readonly name: string;
  readonly inUse: boolean;
}

export interface MagnetGear {
  readonly toolClass: ToolClass;
  readonly level: Level;
  /** `Rope magnet L2`. */
  readonly label: string;
  readonly capacityGrams: number;
  readonly next: NextUpgrade;
}

export interface CableGear {
  readonly level: Level;
  /** `Cable L1`. */
  readonly label: string;
  readonly reachCells: number;
  readonly reachMeters: number;
  readonly next: NextUpgrade;
}

export interface CargoGear {
  readonly vehicleClass: ToolClass;
  readonly level: Level;
  /** `Starter car hold L1`. */
  readonly label: string;
  readonly capacityGrams: number;
  readonly next: NextUpgrade;
}

export interface DetectorGear {
  /** Undefined when no detector is owned. */
  readonly detector: DetectorLevel | undefined;
  /** `Pinpointer L1`, or `Metal detector` when none is owned. */
  readonly label: string;
  readonly next: NextUpgrade;
}

export interface BombKitGear {
  /** `Bomb Disposal Kit`. */
  readonly label: string;
  readonly owned: boolean;
  readonly next: NextUpgrade;
}

export interface Gear {
  readonly vehicles: readonly VehicleGear[];
  /** The vehicle the Workshop sells next, `max` once the crane truck is owned. */
  readonly nextVehicle: NextUpgrade;
  readonly magnets: readonly MagnetGear[];
  readonly cable: CableGear;
  readonly cargo: readonly CargoGear[];
  readonly detector: DetectorGear;
  readonly bombKit: BombKitGear;
}

const MAX: NextUpgrade = { kind: 'max' };

/** The level of a class in a per class array, 0 when missing or out of range. */
function levelAt(levels: readonly number[], toolClass: ToolClass): Level | undefined {
  const level = levels[toolClass - 1] ?? 0;
  return isLevel(level) ? level : undefined;
}

/** A level as the Gear page writes it after a name: `L2`. */
export function levelTag(level: number): string {
  return `L${level}`;
}

/** The name of a magnet with its level: `Rope magnet L2`. */
export function magnetLabel(toolClass: ToolClass, level: number): string {
  return `${vehicleByClass(toolClass).toolName} ${levelTag(level)}`;
}

/** The name and level of the player's magnet of a class, the name alone when it is not owned. */
export function ownedMagnetLabel(
  profile: Pick<GearProfile, 'magnetLevel'>,
  toolClass: ToolClass,
): string {
  const level = levelAt(profile.magnetLevel, toolClass);
  return level === undefined ? vehicleByClass(toolClass).toolName : magnetLabel(toolClass, level);
}

/** How far a cable level reaches: `3 cells, 9 m`. */
export function reachLabel(cells: number): string {
  return `${cells} cells, ${cells * LAKE_CELL_METERS} m`;
}

/** The scan window of a detector: `3 x 3`. */
export function scanWindowLabel(detector: DetectorLevel): string {
  const side = detector.radius * 2 + 1;
  return `${side} x ${side}`;
}

/** The value column of a line's next purchase: `Next 1,200` coins, or `Max`. */
export function nextText(next: NextUpgrade): {
  readonly value: string;
  readonly unit: string | undefined;
} {
  return next.kind === 'max'
    ? { value: 'Max', unit: undefined }
    : { value: `Next ${formatCoins(BigInt(next.price))}`, unit: 'coins' };
}

/** The next purchase of a SKU, priced from the shop catalog. */
function buy(sku: number): NextUpgrade {
  const item = shopItemBySku(sku);
  return { kind: 'buy', sku, name: item.label, price: item.price };
}

/** The next level of a ladder of three: level 2 or 3, or nothing past the top. */
function nextLevel(level: Level): 2 | 3 | undefined {
  if (level === 1) return 2;
  if (level === 2) return 3;
  return undefined;
}

/** The next magnet of a class at the Workshop. */
export function nextMagnet(toolClass: ToolClass, level: Level): NextUpgrade {
  const next = nextLevel(level);
  return next === undefined ? MAX : buy(magnetSku(toolClass, next));
}

/** The next cable at the Workshop. */
export function nextCable(level: Level): NextUpgrade {
  const next = nextLevel(level);
  return next === undefined ? MAX : buy(cableSku(next));
}

/** The next cargo hold of a vehicle at the Workshop. */
export function nextCargo(vehicleClass: ToolClass, level: Level): NextUpgrade {
  const next = nextLevel(level);
  return next === undefined ? MAX : buy(cargoSku(vehicleClass, next));
}

/** The next detector at the Workshop; level 0 means none is owned yet. */
export function nextDetector(level: number): NextUpgrade {
  const next = level + 1;
  return isLevel(next) ? buy(detectorSku(next)) : MAX;
}

/**
 * The next vehicle at the Workshop: the class right above the largest one owned (a vehicle is
 * bought after the class below it), `max` once the crane truck is owned.
 */
export function nextVehicle(profile: Pick<GearProfile, 'magnetLevel'>): NextUpgrade {
  const owned = TOOL_CLASSES.filter(
    (toolClass) => levelAt(profile.magnetLevel, toolClass) !== undefined,
  );
  const top = owned.at(-1) ?? 1;
  if (top === 1) return buy(vehicleSku(2));
  if (top === 2) return buy(vehicleSku(3));
  if (top === 3) return buy(vehicleSku(4));
  return MAX;
}

/** Everything the player owns, at its level, with the next purchase of each line. */
export function gearOf(profile: GearProfile): Gear {
  const owned = TOOL_CLASSES.flatMap((toolClass) => {
    const level = levelAt(profile.magnetLevel, toolClass);
    return level === undefined ? [] : [{ toolClass, level }];
  });
  const cableLevel: Level = isLevel(profile.cableLevel) ? profile.cableLevel : 1;
  const detector = isLevel(profile.detectorLevel)
    ? forLevel(DETECTOR_LEVELS, profile.detectorLevel)
    : undefined;
  const reachCells = forLevel(CABLE_REACH_CELLS, cableLevel);

  return {
    vehicles: owned.map(({ toolClass }) => ({
      vehicleClass: toolClass,
      name: vehicleByClass(toolClass).name,
      inUse: toolClass === profile.vehicleClass,
    })),
    nextVehicle: nextVehicle(profile),
    magnets: owned.map(({ toolClass, level }) => ({
      toolClass,
      level,
      label: magnetLabel(toolClass, level),
      capacityGrams: magnetCapacityGrams(toolClass, level),
      next: nextMagnet(toolClass, level),
    })),
    cable: {
      level: cableLevel,
      label: `Cable ${levelTag(cableLevel)}`,
      reachCells,
      reachMeters: reachCells * LAKE_CELL_METERS,
      next: nextCable(cableLevel),
    },
    cargo: owned.map(({ toolClass }) => {
      // The hold comes at level 1 with its vehicle.
      const level = levelAt(profile.cargoLevel, toolClass) ?? 1;
      return {
        vehicleClass: toolClass,
        level,
        label: `${vehicleByClass(toolClass).name} hold ${levelTag(level)}`,
        capacityGrams: cargoCapacityGrams(toolClass, level),
        next: nextCargo(toolClass, level),
      };
    }),
    detector: {
      detector,
      label:
        detector === undefined ? 'Metal detector' : `${detector.name} ${levelTag(detector.level)}`,
      next: nextDetector(profile.detectorLevel),
    },
    bombKit: {
      label: shopItemBySku(BOMB_KIT_SKU).label,
      owned: profile.bombKit,
      next: profile.bombKit ? MAX : buy(BOMB_KIT_SKU),
    },
  };
}
