import { CABLE_REACH_CELLS } from './tools.ts';
import {
  CABLE_LEVELS,
  ZONE_IDS,
  forLake,
  forLevel,
  type CableLevel,
  type LakeId,
  type LocationId,
  type PerLake,
  type PerLevel,
  type PerZone,
  type ToolClass,
  type ZoneId,
} from './types.ts';
import { vehicleByClass } from './vehicles.ts';

/** Each lake is a square grid; the cell index is `y * GRID_SIZE + x` (PRD 5.2). */
export const GRID_SIZE = 12;
export const CELL_COUNT = GRID_SIZE * GRID_SIZE;

/**
 * Minimum travel time enforced on chain, per km of road (PRD 8.3, ADR 0018). The client sends
 * `travel` when the player sets off, so this must stay shorter than the fastest drive from the
 * departure point: at 110 km/h the shortest road (Village Pond) leaves 11 s of margin on the
 * local chain and covers a full 12 s Sepolia slot. Never zero: a trip still takes 9 s or more.
 */
export const TRAVEL_SECONDS_PER_KM = 12;

/** Time the 3D drive takes at normal speed, per km of road (PRD 8.3). Client side target. */
export const DRIVE_SECONDS_PER_KM = 72;

/**
 * A tow takes this many times the minimum travel time (PRD 8.3): 84 s per km, about the 90 s of
 * the tow before ADR 0018, so the tow truck keeps its pace and the tow its time penalty.
 */
export const TOW_TIME_FACTOR = 7;

export interface Zone {
  readonly id: ZoneId;
  readonly name: string;
  /** Rings are measured from the shoreline: `min(x, y, 11 - x, 11 - y)`. */
  readonly minRing: number;
  readonly maxRing: number;
  readonly cellCount: number;
}

/**
 * Zones are depth bands for the odds only (ADR 0016): deeper water holds better finds. How far a
 * cast goes depends on the cable and on where the player stands, not on the zone
 * (`withinCableReach`).
 */
export const ZONES: PerZone<Zone> = [
  { id: 0, name: 'Shore', minRing: 0, maxRing: 1, cellCount: 80 },
  { id: 1, name: 'Mid', minRing: 2, maxRing: 3, cellCount: 48 },
  { id: 2, name: 'Deep', minRing: 4, maxRing: 5, cellCount: 16 },
];

export interface Location {
  readonly id: LocationId;
  readonly name: string;
  /** Road distance from the town junction in meters. All roads meet there (PRD 5.1). */
  readonly distanceMeters: number;
  /** True when all players fish one common lakebed. */
  readonly shared: boolean;
  /**
   * Tool classes that may be used here. Empty for Town. Every location is open from the start
   * (ADR 0014): what a player can drive to and lift here is gated only by the tools it owns.
   */
  readonly toolClasses: readonly ToolClass[];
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
};

export const LAKES: PerLake<Lake> = [
  {
    id: 1,
    name: 'Village Pond',
    distanceMeters: 800,
    shared: false,
    toolClasses: [1, 2, 3],
  },
  {
    id: 2,
    name: 'Forest Lake',
    distanceMeters: 1_500,
    shared: false,
    toolClasses: [1, 2],
  },
  {
    id: 3,
    name: 'City River',
    distanceMeters: 1_200,
    shared: false,
    toolClasses: [1, 2, 3, 4],
  },
  {
    id: 4,
    name: 'Quarry Lake',
    distanceMeters: 2_500,
    shared: true,
    toolClasses: [1, 2, 3, 4],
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

/** Column (x) and row (y) of a cell. */
export function cellXY(cell: number): { readonly x: number; readonly y: number } {
  assertCell(cell);
  return { x: cell % GRID_SIZE, y: Math.floor(cell / GRID_SIZE) };
}

/**
 * True for a cell of the outer ring (ring 0), the water along the bank. A cast names the shore
 * cell the player casts from (its anchor), and the cable reach is measured from it (ADR 0016).
 */
export function isShoreCell(cell: number): boolean {
  return Number.isInteger(cell) && cell >= 0 && cell < CELL_COUNT && cellRing(cell) === 0;
}

/** The 44 shore cells in ascending order. */
export const SHORE_CELLS: readonly number[] = Array.from(
  { length: CELL_COUNT },
  (_, cell) => cell,
).filter(isShoreCell);

/** Squared straight line distance between the middles of two cells, in cells. */
export function cellDistanceSquared(a: number, b: number): number {
  const from = cellXY(a);
  const to = cellXY(b);
  return (from.x - to.x) ** 2 + (from.y - to.y) ** 2;
}

/** The squared reach of a cable level, in cells: what the contract compares against. */
export function cableReachSquared(
  cableLevel: CableLevel,
  reach: PerLevel<number> = CABLE_REACH_CELLS,
): number {
  return forLevel(reach, cableLevel) ** 2;
}

/**
 * True when a cable of this level reaches `cell` from the shore cell `anchor` (PRD 8.4, ADR 0016).
 * False when the anchor is not a shore cell. The contract checks the same rule on every cast and
 * treasure map.
 */
export function withinCableReach(
  anchor: number,
  cell: number,
  cableLevel: CableLevel,
  reach: PerLevel<number> = CABLE_REACH_CELLS,
): boolean {
  if (!isShoreCell(anchor)) return false;
  return cellDistanceSquared(anchor, cell) <= cableReachSquared(cableLevel, reach);
}

/** The lowest cable level that reaches `cell` from `anchor`, or undefined if none does. */
export function cableLevelToReach(
  anchor: number,
  cell: number,
  reach: PerLevel<number> = CABLE_REACH_CELLS,
): CableLevel | undefined {
  return CABLE_LEVELS.find((level) => withinCableReach(anchor, cell, level, reach));
}

/**
 * The lowest cable level that reaches at least one cell of the zone from some shore cell: the
 * level from which a player who walks along the bank can fish that zone.
 */
export function zoneCableLevel(
  zone: ZoneId,
  reach: PerLevel<number> = CABLE_REACH_CELLS,
): CableLevel | undefined {
  if (reach === CABLE_REACH_CELLS) {
    shippedZoneLevels ??= ZONE_IDS.map((id) => searchZoneCableLevel(id, CABLE_REACH_CELLS));
    return shippedZoneLevels[zone];
  }
  return searchZoneCableLevel(zone, reach);
}

/** `zoneCableLevel` of the shipped reach, worked out once. */
let shippedZoneLevels: readonly (CableLevel | undefined)[] | undefined;

function searchZoneCableLevel(zone: ZoneId, reach: PerLevel<number>): CableLevel | undefined {
  return CABLE_LEVELS.find((level) =>
    SHORE_CELLS.some((anchor) =>
      Array.from({ length: CELL_COUNT }, (_, cell) => cell).some(
        (cell) => cellZone(cell) === zone && withinCableReach(anchor, cell, level, reach),
      ),
    ),
  );
}

/** Zones a cable of this level reaches from some shore cell, from the shore outward. */
export function reachableZones(
  cableLevel: CableLevel,
  reach: PerLevel<number> = CABLE_REACH_CELLS,
): readonly ZoneId[] {
  return ZONE_IDS.filter((zone) => {
    const needed = zoneCableLevel(zone, reach);
    return needed !== undefined && needed <= cableLevel;
  });
}

/**
 * The shore cell nearest a point of the grid, given in cell units: column `gx` and row `gy`, cell
 * (x, y) covering x to x + 1 and y to y + 1. Points off the grid (the bank) are fine. This is the
 * anchor a player standing there casts from; ties go to the lower cell index.
 */
export function nearestShoreCell(gx: number, gy: number): number {
  if (!Number.isFinite(gx) || !Number.isFinite(gy)) {
    throw new RangeError(`Grid point (${gx}, ${gy}) is not finite.`);
  }
  let best = SHORE_CELLS[0] ?? 0;
  let bestDistance = Infinity;
  for (const cell of SHORE_CELLS) {
    const { x, y } = cellXY(cell);
    const distance = (x + 0.5 - gx) ** 2 + (y + 0.5 - gy) ** 2;
    if (distance < bestDistance) {
      best = cell;
      bestDistance = distance;
    }
  }
  return best;
}

/**
 * The shore cell nearest a cell: where a player who walks the bank to cast at it stands. Its
 * distance to the cell is the cell's ring, so a cable that reaches a ring reaches every cell of it
 * from there. A shore cell is its own.
 */
export function shoreCellFacing(cell: number): number {
  const { x, y } = cellXY(cell);
  return nearestShoreCell(x + 0.5, y + 0.5);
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
