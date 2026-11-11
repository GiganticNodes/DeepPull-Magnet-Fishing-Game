import {
  forLake,
  type CableLevel,
  type LakeId,
  type LocationId,
  type PerLake,
  type PerZone,
  type ToolClass,
  type ZoneId,
} from './types.ts';
import { vehicleByClass } from './vehicles.ts';

/** Each lake is a square grid; the cell index is `y * GRID_SIZE + x` (PRD 5.2). */
export const GRID_SIZE = 12;
export const CELL_COUNT = GRID_SIZE * GRID_SIZE;

/** Seconds a cell cannot be cast again after any cast (PRD 5.2). */
export const CELL_COOLDOWN_SECONDS = 900;

/** Minimum travel time enforced on chain, per km of road (PRD 8.3). */
export const TRAVEL_SECONDS_PER_KM = 45;

/** Time the 3D drive takes at normal speed, per km of road (PRD 8.3). Client side target. */
export const DRIVE_SECONDS_PER_KM = 72;

/** A tow takes this many times the minimum travel time (PRD 8.3). */
export const TOW_TIME_FACTOR = 2;

export interface Zone {
  readonly id: ZoneId;
  readonly name: string;
  /** Rings are measured from the shoreline: `min(x, y, 11 - x, 11 - y)`. */
  readonly minRing: number;
  readonly maxRing: number;
  readonly cellCount: number;
  /** Cable level that reaches this zone. */
  readonly cableLevel: CableLevel;
}

export const ZONES: PerZone<Zone> = [
  { id: 0, name: 'Shore', minRing: 0, maxRing: 1, cellCount: 80, cableLevel: 1 },
  { id: 1, name: 'Mid', minRing: 2, maxRing: 3, cellCount: 48, cableLevel: 2 },
  { id: 2, name: 'Deep', minRing: 4, maxRing: 5, cellCount: 16, cableLevel: 3 },
];

export interface Location {
  readonly id: LocationId;
  readonly name: string;
  /** Road distance from the town junction in meters. All roads meet there (PRD 5.1). */
  readonly distanceMeters: number;
  /** True when all players fish one common lakebed. */
  readonly shared: boolean;
  /** Tool classes that may be used here. Empty for Town. */
  readonly toolClasses: readonly ToolClass[];
  /** Coin price of the permit. 0 when access is free. */
  readonly permitPrice: number;
}

export interface Lake extends Location {
  readonly id: LakeId;
}

export const TOWN: Location = {
  id: 0,
  name: 'Town',
  distanceMeters: 0,
  shared: false,
  toolClasses: [],
  permitPrice: 0,
};

export const LAKES: PerLake<Lake> = [
  {
    id: 1,
    name: 'Village Pond',
    distanceMeters: 800,
    shared: false,
    toolClasses: [1, 2, 3],
    permitPrice: 0,
  },
  {
    id: 2,
    name: 'Forest Lake',
    distanceMeters: 1_500,
    shared: false,
    toolClasses: [1, 2],
    permitPrice: 450,
  },
  {
    id: 3,
    name: 'City River',
    distanceMeters: 1_200,
    shared: false,
    toolClasses: [1, 2, 3, 4],
    permitPrice: 700,
  },
  {
    id: 4,
    name: 'Quarry Lake',
    distanceMeters: 2_500,
    shared: true,
    toolClasses: [1, 2, 3, 4],
    permitPrice: 2_800,
  },
];

export const LOCATIONS: readonly Location[] = [TOWN, ...LAKES];

export function lakeById(lakeId: LakeId): Lake {
  return forLake(LAKES, lakeId);
}

function assertCell(cell: number): void {
  if (!Number.isInteger(cell) || cell < 0 || cell >= CELL_COUNT) {
    throw new RangeError(`Cell index ${cell} is outside 0 to ${CELL_COUNT - 1}.`);
  }
}

export function cellIndex(x: number, y: number): number {
  for (const coordinate of [x, y]) {
    if (!Number.isInteger(coordinate) || coordinate < 0 || coordinate >= GRID_SIZE) {
      throw new RangeError(`Cell coordinate ${coordinate} is outside 0 to ${GRID_SIZE - 1}.`);
    }
  }
  return y * GRID_SIZE + x;
}

/** Distance of a cell from the shoreline, 0 at the edge and 5 in the middle. */
export function cellRing(cell: number): number {
  assertCell(cell);
  const x = cell % GRID_SIZE;
  const y = Math.floor(cell / GRID_SIZE);
  return Math.min(x, y, GRID_SIZE - 1 - x, GRID_SIZE - 1 - y);
}

export function cellZone(cell: number): ZoneId {
  const ring = cellRing(cell);
  for (const zone of ZONES) {
    if (ring >= zone.minRing && ring <= zone.maxRing) return zone.id;
  }
  throw new RangeError(`Ring ${ring} of cell ${cell} belongs to no zone.`);
}

export function isToolAllowed(lakeId: LakeId, toolClass: ToolClass): boolean {
  return lakeById(lakeId).toolClasses.includes(toolClass);
}

/** Allowed tool classes of a lake as a bit mask: class 1 is bit 0, class 4 is bit 3. */
export function toolMask(lakeId: LakeId): number {
  return lakeById(lakeId).toolClasses.reduce((mask, toolClass) => mask | (1 << (toolClass - 1)), 0);
}

function distanceFromTown(id: LocationId): number {
  return id === 0 ? TOWN.distanceMeters : lakeById(id).distanceMeters;
}

/** Road distance between two locations in meters: both legs run through the town junction. */
export function roadMeters(from: LocationId, to: LocationId): number {
  return from === to ? 0 : distanceFromTown(from) + distanceFromTown(to);
}

/**
 * Minimum travel time in whole seconds. The division rounds down, exactly like
 * the integer division the contract performs, so Town to Forest Lake (1.5 km)
 * is 67 seconds.
 */
export function travelSeconds(from: LocationId, to: LocationId): number {
  return Math.floor((roadMeters(from, to) * TRAVEL_SECONDS_PER_KM) / 1_000);
}

/**
 * Fuel units a trip costs. Validation guarantees the result is a whole number
 * for every pair of locations and every vehicle.
 */
export function fuelUnits(from: LocationId, to: LocationId, vehicleClass: ToolClass): number {
  return (roadMeters(from, to) * vehicleByClass(vehicleClass).fuelPerKm) / 1_000;
}
