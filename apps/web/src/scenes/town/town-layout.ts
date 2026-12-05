import type { CharacterId, LakeId } from '@deeppull/game-data';

import { modelSlotOf } from '../../assets/manifest.ts';
import { roadsideLampPose } from '../../systems/terrain/furniture.ts';
import { headingOf, placeOf, type Place, type Pose } from '../../systems/world-layout.ts';

/**
 * Where everything of Town stands (PRD 5.4 and 13.2), in meters around the town junction at
 * `placeOf(0)`. The four roads leave the junction straight north, east, south, and west, so the
 * buildings stand in the four corners between them, their fronts turned to the square. Pure
 * data and helpers; tests keep everything inside Town and off the roads.
 *
 * A pose's heading is the way the front of a building or a person faces (`world-layout.ts`).
 */

export type TownBuildingId =
  | 'scrap-shop'
  | 'workshop-garage'
  | 'fuel-station'
  | 'museum'
  | 'market-stall'
  | 'notice-board'
  | 'house-1'
  | 'house-2'
  | 'house-3'
  | 'house-4';

/** The kind of a building, which decides its placeholder model. */
export type TownBuildingKind =
  'shop' | 'workshop' | 'fuelStation' | 'museum' | 'stall' | 'board' | 'houseGable' | 'houseFront';

export interface TownBuilding {
  readonly id: TownBuildingId;
  readonly kind: TownBuildingKind;
  /** The center of the footprint, facing the way the front looks. */
  readonly pose: Pose;
  /** Footprint along the front (local X) and from back to front (local Z), in meters. */
  readonly width: number;
  readonly depth: number;
  /** Wall and roof colors of a house; the counters have their own. */
  readonly walls?: string;
  readonly roof?: string;
}

const TOWN = placeOf(0);

/** The pose of something at `(x, z)` of Town, its front turned to the junction. */
function facingSquare(x: number, z: number): Pose {
  return { x: TOWN.x + x, z: TOWN.z + z, heading: headingOf(-x, -z) };
}

function at(x: number, z: number, heading: number): Pose {
  return { x: TOWN.x + x, z: TOWN.z + z, heading };
}

/** The paved square around the junction. */
export const SQUARE_RADIUS_METERS = 20;

export const TOWN_BUILDINGS: readonly TownBuilding[] = [
  // North east: the merchant's shop.
  { id: 'scrap-shop', kind: 'shop', pose: facingSquare(21, -21), width: 10, depth: 8 },
  // South east: the workshop with its garage.
  { id: 'workshop-garage', kind: 'workshop', pose: facingSquare(26, 25), width: 14, depth: 10 },
  // On the east road, before it turns into the forest track: the fuel station, facing the road.
  { id: 'fuel-station', kind: 'fuelStation', pose: at(48, -13, 0), width: 12, depth: 12 },
  // South west: the museum.
  { id: 'museum', kind: 'museum', pose: facingSquare(-27, 26), width: 16, depth: 13 },
  // North west, on the square: the street vendor's stall.
  { id: 'market-stall', kind: 'stall', pose: facingSquare(-12, -12), width: 3.4, depth: 2.6 },
  // South west, on the square: the kid's notice board.
  { id: 'notice-board', kind: 'board', pose: facingSquare(-10, 10), width: 2.6, depth: 1.2 },
  {
    id: 'house-1',
    kind: 'houseGable',
    pose: facingSquare(-30, -28),
    width: 8,
    depth: 7,
    walls: '#e4d8b8',
    roof: '#b5643c',
  },
  {
    id: 'house-2',
    kind: 'houseFront',
    pose: facingSquare(46, 46),
    width: 7,
    depth: 8,
    walls: '#8aa37b',
    roof: '#55626a',
  },
  {
    id: 'house-3',
    kind: 'houseGable',
    pose: facingSquare(-52, 50),
    width: 8,
    depth: 7,
    walls: '#d9b26a',
    roof: '#55626a',
  },
  {
    id: 'house-4',
    kind: 'houseFront',
    pose: facingSquare(36, -48),
    width: 7,
    depth: 8,
    walls: '#c9cfd2',
    roof: '#b5643c',
  },
];

export function townBuilding(id: TownBuildingId): TownBuilding {
  const building = TOWN_BUILDINGS.find((candidate) => candidate.id === id);
  if (building === undefined) throw new RangeError(`Town has no building ${id}.`);
  return building;
}

/** A point given in the frame of a pose (X across its front, Z out of its front) in the world. */
export function localToWorld(pose: Pose, x: number, z: number): Place {
  const cos = Math.cos(pose.heading);
  const sin = Math.sin(pose.heading);
  return { x: pose.x + x * cos + z * sin, z: pose.z - x * sin + z * cos };
}

/** The four corners of a footprint, grown by `margin` on every side. */
export function footprintCorners(building: TownBuilding, margin = 0): Place[] {
  const halfWidth = building.width / 2 + margin;
  const halfDepth = building.depth / 2 + margin;
  return [
    localToWorld(building.pose, -halfWidth, -halfDepth),
    localToWorld(building.pose, halfWidth, -halfDepth),
    localToWorld(building.pose, halfWidth, halfDepth),
    localToWorld(building.pose, -halfWidth, halfDepth),
  ];
}

/**
 * Where a person of a counter stands, in the frame of its building, facing out of the front.
 * Each one stands on flat footing, never on steps, and clear of its building's model; the
 * people stand at the height of the surface under them (`town-footing.ts`), so the attendant
 * stands on the station's raised slab. The placement checks (`placement-audit.test.ts`) hold
 * every spot to that against the shipped models.
 */
export interface CounterSpot {
  readonly character: Exclude<CharacterId, 'angler'>;
  readonly building: TownBuildingId;
  readonly x: number;
  readonly z: number;
}

export const COUNTER_SPOTS: readonly CounterSpot[] = [
  // Between the shop door and the counter table under the awning.
  { character: 'merchant', building: 'scrap-shop', x: 0, z: 4.8 },
  // Beside the workbench, next to the garage door.
  { character: 'mechanic', building: 'workshop-garage', x: -3.6, z: 5.9 },
  // Between the two pump islands under the canopy, on the station's slab.
  { character: 'fuelAttendant', building: 'fuel-station', x: 0, z: 3 },
  // On the paving in front of the museum steps, which end 7.5 m out of the middle.
  { character: 'curator', building: 'museum', x: 0, z: 8.3 },
  // Behind the stall's counter, clear of the boot rack on its right.
  { character: 'streetVendor', building: 'market-stall', x: -0.2, z: -0.35 },
  // Beside the notice board.
  { character: 'kid', building: 'notice-board', x: 1.75, z: 0.7 },
];

/** Where each character of Town stands, facing out of its counter. */
export const TOWN_CHARACTER_POSES: Readonly<Record<CounterSpot['character'], Pose>> =
  Object.fromEntries(
    COUNTER_SPOTS.map((spot) => {
      const building = townBuilding(spot.building);
      return [
        spot.character,
        { ...localToWorld(building.pose, spot.x, spot.z), heading: building.pose.heading },
      ];
    }),
  ) as Record<CounterSpot['character'], Pose>;

/**
 * The merchant's counter in his frame (meters, +X to his left, +Z the way he faces): its top
 * at 0.900 m, where the asset lane measured his `weigh` clip and stood the counter scale
 * (`systems/town/counter-scale.ts`, which spans 0.25 to 0.55 m in front of him and 0.21 to
 * 0.45 m to his right); its back 2 cm clear of his apron.
 */
export const MERCHANT_COUNTER = {
  x: -0.15,
  back: 0.21,
  front: 0.85,
  width: 1.7,
  top: 0.9,
} as const;

/** The fuel pumps, in the frame of the fuel station: left and right of the attendant. */
export const FUEL_PUMP_SPOTS: readonly (readonly [number, number])[] = [
  [-2.6, 3],
  [2.6, 3],
];

/** The fuel pumps in the world. */
export const FUEL_PUMP_POSES: readonly Pose[] = FUEL_PUMP_SPOTS.map(([x, z]) => {
  const station = townBuilding('fuel-station').pose;
  return { ...localToWorld(station, x, z), heading: station.heading };
});

/**
 * True when the fuel station's model is shipped: it brings two pumps of its own on raised
 * islands either side of the attendant, so the separate pumps at `FUEL_PUMP_POSES` stand only
 * beside the placeholder station (`StationPumps`) and collide only then (`TownSolids`).
 */
export function stationModelHasPumps(): boolean {
  return modelSlotOf('fuel-station').available;
}

/**
 * A street lamp beside a road of Town, `meters` from the junction on `side` (1 is the right when
 * driving toward the lake). The roads bend gently inside Town (up to about 4.7 m off the axes),
 * so the lamp follows the road's center line, not the axis, and stands at the setback of every
 * street lamp (`roadsideLampPose`), its arm over the edge line.
 */
function streetLamp(lakeId: LakeId, meters: number, side: 1 | -1): Pose {
  const { x, z, heading } = roadsideLampPose(lakeId, meters, side);
  return { x, z, heading };
}

/**
 * The corner lamps of the square stand turned this far around its middle from the diagonals, so
 * the three that sit where a path leaves the square for a counter (`town-models.ts`) stand
 * beside the path, not on it (`access-audit.test.ts`).
 */
const CORNER_LAMP_TURN = 0.12;

/** A lamp at the corner of the square at `(x, z)` on a diagonal, turned off it. */
function cornerLamp(x: number, z: number): Pose {
  const cos = Math.cos(CORNER_LAMP_TURN);
  const sin = Math.sin(CORNER_LAMP_TURN);
  return facingSquare(x * cos - z * sin, x * sin + z * cos);
}

/**
 * The street lamps: four on the corners of the square and two along each road, a step off the
 * road, their arms reaching over it.
 */
export const LAMP_POSES: readonly Pose[] = [
  cornerLamp(14.5, -14.5),
  cornerLamp(14.5, 14.5),
  cornerLamp(-14.5, 14.5),
  cornerLamp(-14.5, -14.5),
  // North road, toward Village Pond.
  streetLamp(1, 34, 1),
  streetLamp(1, 66, -1),
  // East road, toward Forest Lake.
  streetLamp(2, 34, 1),
  streetLamp(2, 66, -1),
  // South road, toward City River.
  streetLamp(3, 38, 1),
  streetLamp(3, 70, -1),
  // West road, toward Quarry Lake.
  streetLamp(4, 38, 1),
  streetLamp(4, 70, -1),
];

/** Benches around the square, facing its middle. */
export const BENCH_POSES: readonly Pose[] = [
  facingSquare(11, -6.5),
  facingSquare(6.5, 11),
  facingSquare(-11, 6.5),
  facingSquare(-6.5, -11),
];

/**
 * Where the player stands up in Town: on the square, south east of the junction, looking north
 * east to the merchant's shop.
 */
export const TOWN_SPAWN: Pose = at(6.5, 7.5, Math.PI * 0.75);

/**
 * A free spot for the parked vehicle: beside the south road, next to the square, pointing north.
 * The tests keep it clear of buildings, lamps, and benches; the driving system may use it.
 */
export const TOWN_PARKING: Pose = at(7.5, 21, Math.PI);
