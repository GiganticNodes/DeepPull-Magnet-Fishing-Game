import type { LakeId } from '@deeppull/game-data';

import { HERDS, homeOf } from '../../entities/animals/habitats.ts';
import {
  BENCH_POSES,
  FUEL_PUMP_POSES,
  LAMP_POSES,
  SQUARE_RADIUS_METERS,
  TOWN_BUILDINGS,
  TOWN_CHARACTER_POSES,
  TOWN_PARKING,
  TOWN_SPAWN,
  footprintCorners,
  localToWorld,
  townBuilding,
  type TownBuildingId,
} from '../../scenes/town/town-layout.ts';
import { biomeWeights, emptyWeights } from '../terrain/biomes.ts';
import { groundHeight } from '../terrain/ground.ts';
import { fenceLinePanels, lampPosts, roadSigns, roadsideLampPose } from '../terrain/furniture.ts';
import { createRandom, type Random } from '../terrain/random.ts';
import { ROAD_SHOULDERS, surfaceOfWidth } from '../terrain/road-mesh.ts';
import { palmAllowed } from '../terrain/tree-mix.ts';
import {
  areaAt,
  bridgeOf,
  forwardOf,
  headingOf,
  nearChannel,
  nearestRoad,
  placeOf,
  pointAlong,
  roadEdgeDistance,
  roadOf,
  type Place,
  type Pose,
} from '../world-layout.ts';
import { fixedAccessZones, wayOutline } from './access.ts';
import { DRESSING_BOXES } from './dressing-models.ts';
import { entranceOf } from './entrances.ts';
import { outlineGap, type GroundSpot } from './footing.ts';
import { SETTLEMENTS, type Settlement, type SettlementStyle } from './settlements.ts';

/**
 * The lots of the settlements along the roads (presentation only, off chain): houses facing the
 * road a few meters back from its edge, in rows with gaps, each with what a lived-in lot has:
 * a driveway with a parked car, a garden fence or a hedge, bushes by the porch, a tree behind
 * the house, street lamps on Town's streets, a stall and a muddy yard on farms, a tent by a
 * forest cabin. The fuel stop has a filling station and a repair garage. Direction signposts
 * stand only at junctions (`signposts.ts`), never along a settlement's straight road. Only
 * shipped models are used (`LOT_MODELS`).
 *
 * Pure and deterministic: every client builds the same lots from the settlement seeds. Lots
 * never stand on a road, the bridge, a channel, a lake area or its water, another lot, or what
 * Town already holds (its buildings, paths, square, lamps, benches, people, parking, animals);
 * their props keep clear of the lamps, fences, and signs along the roads. A lot's ways in (its
 * footpath and driveway, `access.ts`) run clear from the road to the door and the parked car: a
 * lot whose ways in would cross a lamp, a sign, or another lot's piece moves along the road, and
 * nothing placed after it stands in them; the road fence line yields to them instead (the fences
 * open there, `road-fences.ts`). Nothing stands in the fixed ways in either (Town's paths and
 * parking, the junction mouths). Every building stands
 * level on its footing: the settlements' roadside is graded flat (`settlements.ts`), and a lot
 * whose ground still varies more than `FOOTING_SPREAD_METERS` is skipped. The scene draws the
 * lots (`scenes/world/RoadsideLots.tsx`), collides with them (`RoadsideSolids.tsx`), the maps
 * draw their buildings (`roadsideFootprints`), and the scatter keeps its trees and rocks out of
 * their yards (`clearOfLots`).
 */

/** The models that stand on lots. Every one is a shipped model slot. */
export const LOT_MODELS = [
  'house-1',
  'house-2',
  'house-3',
  'house-4',
  'workshop-garage',
  'fuel-station',
  'market-stall',
  'ambient-car-1',
  'ambient-car-2',
  'ambient-car-3',
  'fence',
  'bush',
  'tree-broadleaf',
  'tree-conifer',
  'tree-palm',
  'bench',
  'lamp-post',
  'mud-patch',
  'camping-tent',
  'campfire',
] as const;

export type LotModelId = (typeof LOT_MODELS)[number];

/** How a model is drawn with distance: its levels of detail and how far it is seen. */
export type LotModelClass = 'building' | 'vehicle' | 'tree' | 'prop';

/**
 * The box of a model on the ground in its own frame (front toward +Z), in meters, as the shipped
 * file measures it (`roadside-lots.test.ts` checks these against the files), and its class.
 */
export interface LotModelBox {
  readonly minX: number;
  readonly maxX: number;
  readonly minZ: number;
  readonly maxZ: number;
  readonly height: number;
  readonly kind: LotModelClass;
}

export const LOT_MODEL_BOXES: Readonly<Record<LotModelId, LotModelBox>> = {
  'house-1': { minX: -3.77, maxX: 3.79, minZ: -2.92, maxZ: 4.57, height: 6.71, kind: 'building' },
  'house-2': { minX: -4.24, maxX: 4.24, minZ: -4.07, maxZ: 4.37, height: 9.22, kind: 'building' },
  'house-3': { minX: -4.51, maxX: 4.88, minZ: -4.74, maxZ: 6.22, height: 9.44, kind: 'building' },
  'house-4': { minX: -3.9, maxX: 3.9, minZ: -4.15, maxZ: 4.1, height: 7.08, kind: 'building' },
  'workshop-garage': {
    minX: -6.44,
    maxX: 6.44,
    minZ: -5.75,
    maxZ: 5.75,
    height: 7.57,
    kind: 'building',
  },
  'fuel-station': {
    minX: -5.72,
    maxX: 5.72,
    minZ: -4.26,
    maxZ: 5.15,
    height: 7.01,
    kind: 'building',
  },
  'market-stall': { minX: -1.91, maxX: 1.91, minZ: -1.28, maxZ: 1.28, height: 3.04, kind: 'prop' },
  'ambient-car-1': {
    minX: -1.09,
    maxX: 1.09,
    minZ: -2.27,
    maxZ: 2.27,
    height: 1.78,
    kind: 'vehicle',
  },
  'ambient-car-2': {
    minX: -1.52,
    maxX: 1.52,
    minZ: -2.58,
    maxZ: 2.56,
    height: 3.84,
    kind: 'vehicle',
  },
  'ambient-car-3': {
    minX: -1.01,
    maxX: 1.01,
    minZ: -1.79,
    maxZ: 1.79,
    height: 2.11,
    kind: 'vehicle',
  },
  fence: { minX: -1.07, maxX: 1.06, minZ: -0.17, maxZ: 0.2, height: 1.26, kind: 'prop' },
  bush: { minX: -0.73, maxX: 0.75, minZ: -0.63, maxZ: 0.63, height: 1.2, kind: 'prop' },
  // Trees by their trunk: their canopies may reach over a roof, as real ones do.
  'tree-broadleaf': { minX: -0.6, maxX: 0.6, minZ: -0.6, maxZ: 0.6, height: 8, kind: 'tree' },
  'tree-conifer': { minX: -0.6, maxX: 0.6, minZ: -0.6, maxZ: 0.6, height: 11, kind: 'tree' },
  'tree-palm': { minX: -0.5, maxX: 0.5, minZ: -0.5, maxZ: 0.5, height: 9.5, kind: 'tree' },
  // The same bench as the dressing places, measured once (`bench-size.test.ts`).
  bench: { ...DRESSING_BOXES.bench, kind: 'prop' },
  // A lamp by its plinth: its arm (+X, up to 1.23 m) reaches over the road above head height.
  'lamp-post': { minX: -0.46, maxX: 0.46, minZ: -0.46, maxZ: 0.46, height: 3.99, kind: 'prop' },
  'mud-patch': { minX: -1.48, maxX: 1.51, minZ: -1.07, maxZ: 1.04, height: 0.3, kind: 'prop' },
  'camping-tent': { minX: -0.96, maxX: 0.96, minZ: -0.99, maxZ: 1, height: 1.34, kind: 'prop' },
  campfire: { minX: -0.96, maxX: 0.96, minZ: -0.68, maxZ: 0.51, height: 1.5, kind: 'prop' },
};

/** One model standing on a lot: its base, the way its front (+Z) faces, and its scale. */
export interface LotPiece {
  readonly model: LotModelId;
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly heading: number;
  readonly scale: number;
  /** What it takes on the ground: the convex outline of its box, in the world. */
  readonly outline: readonly GroundSpot[];
}

/** A strip of paving on a lot: a driveway, a footpath, a forecourt, or a farmyard. */
export interface LotPaving {
  readonly kind: 'driveway' | 'path' | 'forecourt' | 'farmyard';
  /** The middle of the strip on the ground and the way its length runs. */
  readonly x: number;
  readonly z: number;
  readonly y: number;
  readonly heading: number;
  readonly width: number;
  readonly length: number;
  /**
   * Open, unpaved ground from the strip's road end (its +Z) to the edge of the road surface, in
   * meters: the shoulder or verge a footpath stops at, which stays a way in (`wayOutline` in
   * `access.ts`). 0 for a strip paved up to the road.
   */
  readonly mouth: number;
}

export interface RoadsideLot {
  readonly id: string;
  readonly settlement: string;
  readonly lakeId: LakeId;
  /** The middle of the lot's frontage, in meters along its road from the town junction. */
  readonly meters: number;
  /** The side of the road: 1 is the right when driving toward the lake. */
  readonly side: 1 | -1;
  /** How far the front of the building stands from the edge of the road surface. */
  readonly setback: number;
  readonly building: LotPiece;
  readonly props: readonly LotPiece[];
  readonly paving: readonly LotPaving[];
  /** The whole parcel, from the road edge to the back of the garden: kept free of scatter. */
  readonly yard: readonly GroundSpot[];
}

/** The ground under a building may vary this much: it stands at the lowest point. */
export const FOOTING_SPREAD_METERS = 0.3;
/** Buildings keep this far from the edge of any road surface. */
export const BUILDING_ROAD_METERS = 2;
/** Props keep this far from the edge of any road surface. */
export const PROP_ROAD_METERS = 0.4;
/** Room between two buildings' outlines. */
export const BUILDING_GAP_METERS = 2.5;
/** Room between a prop and anything else. */
export const PROP_GAP_METERS = 0.3;

/** A driveway's width, and the room it adds to the frontage of a lot. */
const DRIVEWAY_METERS = 3.8;
/** Room at each side of a lot's buildings. */
const SIDE_YARD_METERS = 1.2;
/** A garden behind the house, as far back as the parcel goes. */
const BACK_GARDEN_METERS = 7;
/** When a lot cannot stand at a place, the next try is this much farther along the road. */
const RETRY_METERS = 5;
/** Street lamps on lots keep this far from any other street lamp. */
const LAMP_SPACING_METERS = 16;
/** Lot fences run this far back from the road edge at least. */
const MIN_FENCE_LINE_METERS = 1.3;
/** Where a road is fenced (`fenceLinePanels`), lots stand behind the fence. */
const FENCED_SETBACK_METERS = 7;
/**
 * A lot's street lamp stands this far from the middle of its driveway, across the way out: the
 * driveway's half width, the lamp's plinth, and the gap props keep from a way in.
 */
const LAMP_BESIDE_DRIVEWAY = 1.8 + 0.46 + PROP_GAP_METERS;

interface StylePlan {
  /** The houses of the style and their odds. */
  readonly houses: readonly (readonly [LotModelId, number])[];
  /** Buildings that open the row on each side, before the houses (the fuel stop). */
  readonly opening?: Readonly<Partial<Record<1 | -1, readonly LotModelId[]>>>;
  /** Front of the building from the road edge, in meters. */
  readonly setback: readonly [number, number];
  /** Room between two lots, in meters. */
  readonly gap: readonly [number, number];
  readonly car: number;
  readonly fence: number;
  readonly hedge: number;
  readonly porchBush: number;
  readonly tree: number;
  readonly trees: readonly LotModelId[];
  readonly lamps: boolean;
  readonly bench: number;
  readonly stall: number;
  readonly mud: number;
  readonly tent: number;
  readonly paving: LotPaving['kind'];
}

const HOUSES: readonly (readonly [LotModelId, number])[] = [
  ['house-1', 1],
  ['house-2', 1],
  ['house-3', 1],
  ['house-4', 1],
];

const STYLES: Readonly<Record<SettlementStyle, StylePlan>> = {
  town: {
    houses: [
      ['house-1', 1],
      ['house-2', 1.2],
      ['house-3', 1.4],
      ['house-4', 1],
    ],
    setback: [3, 5],
    gap: [1, 3.5],
    car: 0.7,
    fence: 0.45,
    hedge: 0.25,
    porchBush: 0.7,
    tree: 0.5,
    trees: ['tree-broadleaf'],
    lamps: true,
    bench: 0.15,
    stall: 0,
    mud: 0,
    tent: 0,
    paving: 'driveway',
  },
  suburb: {
    houses: HOUSES,
    setback: [4, 7],
    gap: [4, 10],
    car: 0.6,
    fence: 0.55,
    hedge: 0.3,
    porchBush: 0.8,
    tree: 0.75,
    trees: ['tree-broadleaf', 'tree-broadleaf', 'tree-conifer'],
    lamps: false,
    bench: 0.1,
    stall: 0,
    mud: 0,
    tent: 0,
    paving: 'driveway',
  },
  urban: {
    houses: [
      ['house-1', 0.6],
      ['house-2', 1.3],
      ['house-3', 1.6],
      ['house-4', 0.8],
    ],
    setback: [3, 4.5],
    gap: [1, 3],
    car: 0.75,
    fence: 0.3,
    hedge: 0.2,
    porchBush: 0.6,
    tree: 0.45,
    trees: ['tree-palm', 'tree-broadleaf'],
    // The road's own lamps light the city's outskirts: one lamp style per street, and the
    // lots' ornate lamp belongs to Town's streets.
    lamps: false,
    bench: 0.2,
    stall: 0,
    mud: 0,
    tent: 0,
    paving: 'driveway',
  },
  farm: {
    houses: [
      ['house-1', 1.2],
      ['house-4', 1.4],
      ['house-2', 0.6],
    ],
    setback: [7, 8],
    gap: [18, 40],
    car: 0.55,
    fence: 0,
    hedge: 0,
    porchBush: 0.5,
    tree: 0.95,
    trees: ['tree-broadleaf'],
    lamps: false,
    bench: 0.25,
    stall: 0.6,
    mud: 0.7,
    tent: 0,
    paving: 'farmyard',
  },
  forest: {
    houses: [
      ['house-1', 1.3],
      ['house-4', 1.5],
    ],
    setback: [4, 8],
    gap: [10, 24],
    car: 0.5,
    fence: 0.15,
    hedge: 0,
    porchBush: 0.4,
    tree: 0.9,
    trees: ['tree-conifer'],
    lamps: false,
    bench: 0.2,
    stall: 0,
    mud: 0.3,
    tent: 0.4,
    paving: 'farmyard',
  },
  fuelStop: {
    houses: HOUSES,
    opening: { 1: ['fuel-station', 'workshop-garage'] },
    setback: [3.5, 6],
    gap: [3, 8],
    car: 0.6,
    fence: 0.35,
    hedge: 0.2,
    porchBush: 0.6,
    tree: 0.6,
    trees: ['tree-broadleaf'],
    lamps: false,
    bench: 0.15,
    stall: 0,
    mud: 0,
    tent: 0,
    paving: 'driveway',
  },
};

const CARS: readonly LotModelId[] = ['ambient-car-1', 'ambient-car-2', 'ambient-car-3'];

// Geometry helpers.

function boxOf(model: LotModelId): LotModelBox {
  return LOT_MODEL_BOXES[model];
}

/**
 * How far the outline of a model lies inside its box, along its X and Z: fence panels meet end
 * to end in a run, and the foliage of bushes in a hedge may touch.
 */
const OUTLINE_INSET: Readonly<Partial<Record<LotModelId, readonly [number, number]>>> = {
  fence: [0.2, 0],
  bush: [0.35, 0.35],
};

/** The outline of a model's box at a pose. */
export function pieceOutline(model: LotModelId, pose: Pose, scale = 1): GroundSpot[] {
  const box = boxOf(model);
  const [insetX, insetZ] = OUTLINE_INSET[model] ?? [0, 0];
  const minX = box.minX * scale + insetX;
  const maxX = box.maxX * scale - insetX;
  const minZ = box.minZ * scale + insetZ;
  const maxZ = box.maxZ * scale - insetZ;
  return [
    localToWorld(pose, minX, minZ),
    localToWorld(pose, maxX, minZ),
    localToWorld(pose, maxX, maxZ),
    localToWorld(pose, minX, maxZ),
  ];
}

/** A regular polygon around a point: discs as convex outlines. */
function disc(x: number, z: number, radius: number, sides = 8): GroundSpot[] {
  return Array.from({ length: sides }, (_, index) => {
    const angle = (index / sides) * Math.PI * 2;
    return { x: x + Math.cos(angle) * radius, z: z + Math.sin(angle) * radius };
  });
}

/** A rectangle along a heading, by its middle, width (across), and length (along). */
function strip(pose: Pose, width: number, length: number): GroundSpot[] {
  return [
    localToWorld(pose, -width / 2, -length / 2),
    localToWorld(pose, width / 2, -length / 2),
    localToWorld(pose, width / 2, length / 2),
    localToWorld(pose, -width / 2, length / 2),
  ];
}

interface Extent {
  readonly minX: number;
  readonly maxX: number;
  readonly minZ: number;
  readonly maxZ: number;
}

function extentOf(outline: readonly GroundSpot[]): Extent {
  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (const point of outline) {
    minX = Math.min(minX, point.x);
    maxX = Math.max(maxX, point.x);
    minZ = Math.min(minZ, point.z);
    maxZ = Math.max(maxZ, point.z);
  }
  return { minX, maxX, minZ, maxZ };
}

/**
 * Points over a convex outline: its corners, points along its edges, and its middle. A road is
 * wider than the spacing, so one that reaches into an outline crosses these points.
 */
function samplesOf(outline: readonly GroundSpot[], spacing: number): GroundSpot[] {
  const samples: GroundSpot[] = [];
  let sumX = 0;
  let sumZ = 0;
  for (let index = 0; index < outline.length; index += 1) {
    const a = outline[index];
    const b = outline[(index + 1) % outline.length];
    if (a === undefined || b === undefined) continue;
    sumX += a.x;
    sumZ += a.z;
    const steps = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.z - a.z) / spacing));
    for (let step = 0; step < steps; step += 1) {
      samples.push({
        x: a.x + ((b.x - a.x) * step) / steps,
        z: a.z + ((b.z - a.z) * step) / steps,
      });
    }
  }
  samples.push({ x: sumX / outline.length, z: sumZ / outline.length });
  return samples;
}

/** True when a point lies inside a convex outline (either winding). */
export function insideConvex(outline: readonly GroundSpot[], x: number, z: number): boolean {
  let sign = 0;
  for (let index = 0; index < outline.length; index += 1) {
    const a = outline[index];
    const b = outline[(index + 1) % outline.length];
    if (a === undefined || b === undefined) continue;
    const cross = (b.x - a.x) * (z - a.z) - (b.z - a.z) * (x - a.x);
    if (Math.abs(cross) < 1e-12) continue;
    if (sign === 0) sign = Math.sign(cross);
    else if (Math.sign(cross) !== sign) return false;
  }
  return true;
}

// The road.

/** The width of a road at a distance along it, between its points. */
function roadWidthAt(lakeId: LakeId, meters: number): number {
  const road = roadOf(lakeId);
  let previous = road[0];
  for (const point of road) {
    if (point.meters >= meters) {
      if (previous === undefined || point.meters === previous.meters) return point.width;
      const share = (meters - previous.meters) / (point.meters - previous.meters);
      return previous.width + (point.width - previous.width) * share;
    }
    previous = point;
  }
  return previous?.width ?? 0;
}

/**
 * The frame of a lot: its origin on the edge of the road surface at `meters`, on `side`, its
 * +Z turned to the road, so the lot lies at negative Z and its X runs along the road.
 */
function lotFrame(lakeId: LakeId, meters: number, side: 1 | -1, jitter: number): Pose {
  const center = pointAlong(lakeId, meters);
  const forward = forwardOf(center.heading);
  const right = { x: -forward.z, z: forward.x };
  const half = roadWidthAt(lakeId, meters) / 2;
  return {
    x: center.x + right.x * side * half,
    z: center.z + right.z * side * half,
    heading: headingOf(-side * right.x, -side * right.z) + jitter,
  };
}

// What lots must keep clear of.

interface Obstacle {
  readonly outline: readonly GroundSpot[];
  readonly extent: Extent;
  /** Buildings keep a wider gap to buildings than props do. */
  readonly building: boolean;
  /** The road fence line: it opens at a lot's ways in, so they may cross it. */
  readonly yields: boolean;
}

function obstacle(outline: readonly GroundSpot[], building = false, yields = false): Obstacle {
  return { outline, extent: extentOf(outline), building, yields };
}

/** Obstacles by the cells of a grid they touch. */
class ObstacleGrid {
  private readonly cells = new Map<string, Obstacle[]>();
  private static readonly CELL = 32;

  add(item: Obstacle): void {
    for (const key of ObstacleGrid.keys(item.extent, 0)) {
      const list = this.cells.get(key);
      if (list === undefined) this.cells.set(key, [item]);
      else list.push(item);
    }
  }

  /** The obstacles whose cells come within `reach` of an extent, each once. */
  near(extent: Extent, reach: number): Obstacle[] {
    const found = new Set<Obstacle>();
    for (const key of ObstacleGrid.keys(extent, reach)) {
      for (const item of this.cells.get(key) ?? []) found.add(item);
    }
    return [...found];
  }

  private static keys(extent: Extent, reach: number): string[] {
    const cell = ObstacleGrid.CELL;
    const keys: string[] = [];
    const minColumn = Math.floor((extent.minX - reach) / cell);
    const maxColumn = Math.floor((extent.maxX + reach) / cell);
    const minRow = Math.floor((extent.minZ - reach) / cell);
    const maxRow = Math.floor((extent.maxZ + reach) / cell);
    for (let column = minColumn; column <= maxColumn; column += 1) {
      for (let row = minRow; row <= maxRow; row += 1) keys.push(`${column}:${row}`);
    }
    return keys;
  }
}

/** The paths from the square to the fronts of the counters of Town (`town-models.ts`). */
const TOWN_PATHS: readonly TownBuildingId[] = ['scrap-shop', 'workshop-garage', 'museum'];
/** Room kept around Town's buildings, paths, and people. */
const TOWN_MARGIN_METERS = 2;
/** Room kept around the bridge's span along the road and to each side. */
const BRIDGE_CLEAR_METERS = 25;

/** Everything of Town and the roads that lots keep clear of, as outlines. */
function fixedObstacles(): Obstacle[] {
  const town = placeOf(0);
  const items: Obstacle[] = [];
  for (const building of TOWN_BUILDINGS) {
    items.push(obstacle(footprintCorners(building, TOWN_MARGIN_METERS), true));
  }
  for (const id of TOWN_PATHS) {
    const building = townBuilding(id);
    const front = localToWorld(building.pose, 0, building.depth / 2);
    const dx = front.x - town.x;
    const dz = front.z - town.z;
    const distance = Math.hypot(dx, dz);
    const middle = distance / 2;
    items.push(
      obstacle(
        strip(
          {
            x: town.x + (dx / distance) * middle,
            z: town.z + (dz / distance) * middle,
            heading: headingOf(dx, dz),
          },
          2.6 + TOWN_MARGIN_METERS * 2,
          distance,
        ),
      ),
    );
  }
  items.push(obstacle(disc(town.x, town.z, SQUARE_RADIUS_METERS + TOWN_MARGIN_METERS, 24)));
  for (const pose of LAMP_POSES) items.push(obstacle(disc(pose.x, pose.z, 0.8)));
  for (const pose of BENCH_POSES) items.push(obstacle(disc(pose.x, pose.z, 1.4)));
  for (const pose of FUEL_PUMP_POSES) items.push(obstacle(disc(pose.x, pose.z, 1.2)));
  for (const pose of Object.values(TOWN_CHARACTER_POSES)) {
    items.push(obstacle(disc(pose.x, pose.z, 1.5)));
  }
  items.push(obstacle(disc(TOWN_PARKING.x, TOWN_PARKING.z, 4.5)));
  items.push(obstacle(disc(TOWN_SPAWN.x, TOWN_SPAWN.z, 2)));
  // The animals of Town roam around their homes.
  for (const herd of HERDS) {
    if (herd.area !== 0) continue;
    const home = homeOf(herd);
    items.push(obstacle(disc(home.x, home.z, herd.radius + 2, 16)));
  }
  // The fixed ways in: Town's paths and parking, the junction mouths.
  for (const zone of fixedAccessZones()) items.push(obstacle(zone.outline));
  // The road furniture: lamps, fence panels, signs.
  for (const lamp of lampPosts()) items.push(obstacle(disc(lamp.x, lamp.z, 0.6)));
  for (const panel of fenceLinePanels()) {
    const forward = forwardOf(panel.heading);
    items.push(
      obstacle(
        strip(
          {
            x: panel.x + (forward.x * panel.length) / 2,
            z: panel.z + (forward.z * panel.length) / 2,
            heading: panel.heading,
          },
          0.6,
          panel.length,
        ),
        false,
        true,
      ),
    );
  }
  for (const sign of roadSigns()) items.push(obstacle(disc(sign.pose.x, sign.pose.z, 1)));
  const bridge = bridgeOf(1);
  if (bridge !== undefined) {
    const start = pointAlong(1, bridge.start - BRIDGE_CLEAR_METERS);
    const end = pointAlong(1, bridge.end + BRIDGE_CLEAR_METERS);
    const length = Math.hypot(end.x - start.x, end.z - start.z);
    items.push(
      obstacle(
        strip(
          {
            x: (start.x + end.x) / 2,
            z: (start.z + end.z) / 2,
            heading: headingOf(end.x - start.x, end.z - start.z),
          },
          BRIDGE_CLEAR_METERS * 2,
          length,
        ),
        true,
      ),
    );
  }
  return items;
}

/** True where a lot's ground may hold something: dry land outside the lakes and channels. */
function landAt(x: number, z: number): boolean {
  const area = areaAt(x, z);
  if (area !== undefined && area !== 0) return false;
  return !nearChannel(x, z, 4);
}

/** Every street lamp a lot lamp keeps its spacing from. */
function lampSpots(): Place[] {
  return [...LAMP_POSES, ...lampPosts()];
}

/** The state of the generation: what stands already. */
class Placed {
  readonly grid = new ObstacleGrid();
  readonly lamps: Place[] = lampSpots();
  readonly fences = fenceLinePanels();

  constructor() {
    for (const item of fixedObstacles()) this.grid.add(item);
  }

  /**
   * True when an outline keeps its gap from everything placed; a way in (`access`) may cross the
   * road fence line, which opens for it.
   */
  clear(outline: readonly GroundSpot[], building: boolean, access = false): boolean {
    const extent = extentOf(outline);
    const reach = building ? BUILDING_GAP_METERS : PROP_GAP_METERS;
    for (const other of this.grid.near(extent, reach)) {
      if (access && other.yields) continue;
      const gap = building && other.building ? BUILDING_GAP_METERS : PROP_GAP_METERS;
      if (
        extent.minX - gap > other.extent.maxX ||
        extent.maxX + gap < other.extent.minX ||
        extent.minZ - gap > other.extent.maxZ ||
        extent.maxZ + gap < other.extent.minZ
      ) {
        continue;
      }
      if (outlineGap(outline, other.outline) < gap) return false;
    }
    return true;
  }

  /** True when a road fence runs within `reach` of a point. */
  fencedNear(x: number, z: number, reach: number): boolean {
    return this.fences.some((panel) => Math.hypot(panel.x - x, panel.z - z) < reach);
  }

  lampClear(x: number, z: number): boolean {
    return this.lamps.every((lamp) => Math.hypot(lamp.x - x, lamp.z - z) >= LAMP_SPACING_METERS);
  }
}

/**
 * The height a thing stands at on its outline: the lowest ground under it, or undefined when
 * the ground there is not level enough, is wet, or is not land of a lot.
 */
function footingOf(
  outline: readonly GroundSpot[],
  roadMeters: number,
  spread: number,
): number | undefined {
  let low = Infinity;
  let high = -Infinity;
  for (const sample of samplesOf(outline, 2)) {
    if (!landAt(sample.x, sample.z)) return undefined;
    if (roadEdgeDistance(sample.x, sample.z) < roadMeters) return undefined;
    const ground = groundHeight(sample.x, sample.z);
    low = Math.min(low, ground);
    high = Math.max(high, ground);
  }
  if (low < -0.05 || high - low > spread) return undefined;
  return low;
}

/** A piece where it may stand, or undefined. Pieces that stand are added to `placed`. */
function tryPiece(placed: Placed, model: LotModelId, pose: Pose, scale = 1): LotPiece | undefined {
  const box = boxOf(model);
  const building = box.kind === 'building';
  const outline = pieceOutline(model, pose, scale);
  const road = building ? BUILDING_ROAD_METERS : PROP_ROAD_METERS;
  if (!placed.clear(outline, building)) return undefined;
  const y = footingOf(outline, road, building ? FOOTING_SPREAD_METERS : 0.45);
  if (y === undefined) return undefined;
  placed.grid.add(obstacle(outline, building));
  return { model, x: pose.x, y, z: pose.z, heading: pose.heading, scale, outline };
}

function pick<T>(choices: readonly (readonly [T, number])[], roll: number): T {
  const total = choices.reduce((sum, [, weight]) => sum + weight, 0);
  let at = roll * total;
  for (const [choice, weight] of choices) {
    at -= weight;
    if (at < 0) return choice;
  }
  const last = choices.at(-1);
  if (last === undefined) throw new RangeError('Nothing to pick from.');
  return last[0];
}

function between(random: Random, [low, high]: readonly [number, number]): number {
  return low + (high - low) * random();
}

/** The choices of one lot, drawn before it is placed so a failed try never shifts the others. */
interface LotDraw {
  readonly model: LotModelId;
  readonly setback: number;
  readonly jitter: number;
  readonly car: LotModelId | undefined;
  readonly carTurned: boolean;
  /** The side of the house the driveway is on, along the lot's X. */
  readonly driveSide: 1 | -1;
  readonly fence: boolean;
  readonly hedge: boolean;
  readonly bushes: readonly [boolean, boolean];
  readonly bushScale: number;
  readonly tree: LotModelId | undefined;
  readonly treeScale: number;
  readonly bench: boolean;
  readonly stall: boolean;
  readonly mud: boolean;
  readonly tent: boolean;
  readonly gap: number;
}

/** Scratch biome weights for the palm check of a garden tree. */
const LOT_WEIGHTS = emptyWeights();

function drawLot(plan: StylePlan, model: LotModelId, random: Random): LotDraw {
  const values = Array.from({ length: 16 }, () => random());
  const at = (index: number) => values[index] ?? 0;
  const special = model === 'fuel-station' || model === 'workshop-garage';
  return {
    model,
    setback: plan.setback[0] + (plan.setback[1] - plan.setback[0]) * at(0),
    jitter: (at(1) - 0.5) * 0.06,
    car: at(2) < plan.car ? CARS[Math.floor(at(3) * CARS.length) % CARS.length] : undefined,
    carTurned: at(4) < 0.4,
    driveSide: at(5) < 0.5 ? 1 : -1,
    fence: !special && at(6) < plan.fence,
    hedge: !special && at(6) >= plan.fence && at(6) < plan.fence + plan.hedge,
    bushes: [at(7) < plan.porchBush, at(8) < plan.porchBush],
    bushScale: 0.75 + at(9) * 0.4,
    tree:
      at(10) < plan.tree
        ? plan.trees[Math.floor(at(11) * plan.trees.length) % plan.trees.length]
        : undefined,
    treeScale: 0.7 + at(12) * 0.25,
    bench: at(13) < plan.bench,
    stall: !special && at(14) < plan.stall,
    mud: at(14) >= plan.stall && at(14) < plan.stall + plan.mud,
    tent: at(15) < plan.tent,
    gap: between(random, plan.gap),
  };
}

/** The frontage a lot takes along the road. */
function frontageOf(draw: LotDraw): number {
  const box = boxOf(draw.model);
  return (
    box.maxX - box.minX + (draw.car === undefined ? 0 : DRIVEWAY_METERS) + 2 * SIDE_YARD_METERS
  );
}

interface LotContext {
  readonly settlement: Settlement;
  readonly plan: StylePlan;
  readonly side: 1 | -1;
  readonly index: number;
  readonly placed: Placed;
}

/**
 * A paving strip in a lot's frame: x across, from z0 to z1 (both at or below 0.3), with `mouth`
 * meters of open ground from its road end to the road surface.
 */
function paving(
  frame: Pose,
  kind: LotPaving['kind'],
  x: number,
  z0: number,
  z1: number,
  width: number,
  mouth = 0,
): LotPaving {
  const middle = localToWorld(frame, x, (z0 + z1) / 2);
  return {
    kind,
    x: middle.x,
    z: middle.z,
    y: groundHeight(middle.x, middle.z),
    heading: frame.heading,
    width,
    length: Math.abs(z1 - z0),
    mouth,
  };
}

/** Width of a lot's footpath, in meters. */
export const LOT_PATH_WIDTH_METERS = 1.3;
/** A front fence or hedge opens this far either side of the middle of the footpath. */
const PATH_OPENING = LOT_PATH_WIDTH_METERS / 2 + 0.25;
/** The outer edge of the drawn road is found to within this along a footpath, in meters. */
const VERGE_EDGE_TOLERANCE = 0.002;

/**
 * How far out of the drawn road surface a point lies: its distance from the edge of the
 * carriageway less the shoulder or verge the road draws beyond it (`ROAD_SHOULDERS`). Negative
 * on the road, its shoulder, or its verge.
 */
export function outsideRoadSurface(x: number, z: number): number {
  const road = nearestRoad(x, z);
  if (!Number.isFinite(road.edge)) return Infinity;
  return road.edge - ROAD_SHOULDERS[surfaceOfWidth(road.width)];
}

/**
 * Where a footpath of the lot's frame, running at `x` toward the road from `from`, reaches the
 * outer edge of the road's shoulder or verge: the largest z at which the whole width of its end
 * still lies off the drawn road. The shoulder of a Town street reads as its sidewalk, so the
 * path meets it there and never crosses it.
 */
function vergeEdgeZ(frame: Pose, x: number, from: number, width: number): number {
  let end = 0.3;
  for (const across of [-width / 2, 0, width / 2]) {
    const off = (z: number) => {
      const point = localToWorld(frame, x + across, z);
      return outsideRoadSurface(point.x, point.z);
    };
    if (off(from) <= 0) return from;
    let low = from;
    let high = end;
    if (off(high) >= 0) continue;
    while (high - low > VERGE_EDGE_TOLERANCE) {
      const middle = (low + high) / 2;
      if (off(middle) >= 0) low = middle;
      else high = middle;
    }
    end = low;
  }
  return end;
}

/** Builds one lot at `meters`, or undefined when its building cannot stand there. */
function buildLot(context: LotContext, draw: LotDraw, meters: number): RoadsideLot | undefined {
  const { settlement, plan, side, placed } = context;
  const frame0 = lotFrame(settlement.lakeId, meters, side, 0);
  const fenced = placed.fencedNear(frame0.x, frame0.z, 12);
  const setback = fenced ? Math.max(draw.setback, FENCED_SETBACK_METERS + 0.5) : draw.setback;
  const frame = lotFrame(settlement.lakeId, meters, side, draw.jitter);
  const at = (x: number, z: number, heading = frame.heading): Pose => ({
    ...localToWorld(frame, x, z),
    heading,
  });
  const box = boxOf(draw.model);
  const width = box.maxX - box.minX;
  const depth = box.maxZ - box.minZ;
  const driveway = draw.car === undefined ? 0 : DRIVEWAY_METERS;
  const ds = draw.driveSide;
  // The building's middle along the lot, shifted away from the driveway.
  const bx = -ds * (driveway / 2) - (box.minX + box.maxX) / 2;
  const frontZ = -setback;
  const left = bx + box.minX;
  const right = bx + box.maxX;
  const houseSide = ds > 0 ? right : left;
  const yardSide = ds > 0 ? left : right;
  const special = draw.model === 'fuel-station' || draw.model === 'workshop-garage';

  // The paving, laid out first: its ways in must run clear from the road to the door and the
  // car before anything of the lot stands (`access.ts`).
  const pavings: LotPaving[] = [];
  // The footpath runs straight out of the foot of the front steps, centered on them, to the
  // outer edge of the road's shoulder or verge; its mouth across the shoulder stays open.
  const entrance = special ? undefined : entranceOf(draw.model);
  const pathX = bx + (entrance?.x ?? 0);
  if (special) {
    // The forecourt of the fuel station and the apron of the garage: paved up to the road.
    pavings.push(paving(frame, 'forecourt', bx, 0.3, frontZ - depth * 0.6, width + 2));
  } else {
    const footZ = entrance === undefined ? frontZ : frontZ - box.maxZ + entrance.z;
    const endZ = vergeEdgeZ(frame, pathX, footZ, LOT_PATH_WIDTH_METERS);
    if (endZ <= footZ) return undefined;
    pavings.push(
      paving(frame, 'path', pathX, endZ, footZ, LOT_PATH_WIDTH_METERS, Math.max(0, 0.3 - endZ)),
    );
  }
  // The driveway with the car, beside the house.
  const carX = draw.car === undefined ? undefined : houseSide + ds * (driveway / 2);
  const carBox = draw.car === undefined ? undefined : boxOf(draw.car);
  const carLength = carBox === undefined ? 0 : carBox.maxZ - carBox.minZ;
  const carZ = frontZ - 0.6 - carLength / 2;
  const drivewayPaving =
    carX === undefined
      ? undefined
      : paving(frame, plan.paving, carX, 0.3, carZ - carLength / 2 - 0.8, special ? 3.6 : 3);
  const ways = [...pavings, ...(drivewayPaving === undefined ? [] : [drivewayPaving])].map(
    wayOutline,
  );
  if (!ways.every((way) => placed.clear(way, false, true))) return undefined;

  const building = tryPiece(placed, draw.model, at(bx, frontZ - box.maxZ));
  if (building === undefined) return undefined;

  const props: LotPiece[] = [];
  const add = (model: LotModelId, pose: Pose, scale = 1) => {
    const piece = tryPiece(placed, model, pose, scale);
    if (piece !== undefined) props.push(piece);
    return piece;
  };
  // The car on its driveway; the driveway is paved only under a parked car.
  if (draw.car !== undefined && carX !== undefined && drivewayPaving !== undefined) {
    const parked = add(draw.car, at(carX, carZ, frame.heading + (draw.carTurned ? Math.PI : 0)));
    if (parked !== undefined) pavings.push(drivewayPaving);
  }
  // Nothing placed from here on stands in a way in: the lot's own props, the lots after it.
  for (const strip of pavings) placed.grid.add(obstacle(wayOutline(strip)));

  // Street lamps on Town's streets, their arms reaching over the road. A lamp stands where
  // every street lamp does (`roadsideLampPose`): measured from the road's own center line and
  // edge at its place, not from the lot's turned frame, so it keeps its setback on a bend.
  if (plan.lamps) {
    const lampX = carX === undefined ? yardSide - ds * 0.6 : carX - ds * LAMP_BESIDE_DRIVEWAY;
    // The lot's X runs against the way of travel on the right of the road, along it on the left.
    const street = roadsideLampPose(settlement.lakeId, meters - side * lampX, side);
    if (placed.lampClear(street.x, street.z)) {
      const lamp = add('lamp-post', {
        x: street.x,
        z: street.z,
        heading: ornateLampHeading(street.heading),
      });
      if (lamp !== undefined) placed.lamps.push(street);
    }
  }

  // A garden fence or a hedge along the front, open at the path and the driveway.
  const frontage = frontageOf(draw);
  const lotLeft = -frontage / 2;
  const lotRight = frontage / 2;
  const fenceZ = -Math.max(MIN_FENCE_LINE_METERS, setback * 0.4);
  const open = (x0: number, x1: number) =>
    (x1 > pathX - PATH_OPENING && x0 < pathX + PATH_OPENING) ||
    (carX !== undefined && x1 > carX - 1.8 && x0 < carX + 1.8);
  if (draw.fence && !fenced) {
    const panel = boxOf('fence').maxX - boxOf('fence').minX;
    for (let x0 = lotLeft + 0.2; x0 + panel <= lotRight - 0.2; x0 += panel) {
      if (open(x0, x0 + panel)) continue;
      add('fence', at(x0 + panel / 2, fenceZ));
    }
  } else if (draw.hedge && !fenced) {
    for (let x = lotLeft + 0.9; x <= lotRight - 0.9; x += 1.5) {
      if (open(x - 0.75, x + 0.75)) continue;
      add('bush', at(x, fenceZ, frame.heading + x), draw.bushScale);
    }
  }

  // Bushes by the porch, and a bench or a stall on the yard side.
  if (setback >= 2.6) {
    const bushZ = frontZ + 0.9;
    if (draw.bushes[0]) add('bush', at(left + 0.6, bushZ, frame.heading + 1.3), draw.bushScale);
    if (draw.bushes[1]) add('bush', at(right - 0.6, bushZ, frame.heading + 2.1), draw.bushScale);
  }
  if (draw.bench) add('bench', at(yardSide - ds * 1.4, frontZ + 1.2));
  if (draw.stall && !fenced) add('market-stall', at(yardSide - ds * 3, -2.6));

  // A tree behind the house.
  if (draw.tree !== undefined) {
    const pose = at(bx - ds * width * 0.25, frontZ - depth - 3.2, frame.heading + meters);
    // Palms are planted only along the City River's urban bank (`tree-mix.ts`), as in the
    // scatter; anywhere else the garden grows a broadleaf, and no random draw moves.
    const planted =
      draw.tree === 'tree-palm' &&
      !palmAllowed(pose.x, pose.z, biomeWeights(pose.x, pose.z, LOT_WEIGHTS))
        ? 'tree-broadleaf'
        : draw.tree;
    add(planted, pose, draw.treeScale);
  }

  // A muddy farmyard, and a tent with a campfire by a forest cabin.
  if (draw.mud)
    add('mud-patch', at(yardSide - ds * 2.2, frontZ - depth * 0.5, frame.heading + 0.4));
  if (draw.tent) {
    const tentX = yardSide - ds * 2.6;
    add('camping-tent', at(tentX, frontZ - depth * 0.6, frame.heading + ds * 0.5));
    add('campfire', at(tentX, frontZ - depth * 0.6 + 2.6));
  }

  const backZ = frontZ - depth - BACK_GARDEN_METERS;
  const yard = [
    localToWorld(frame, lotLeft, 0),
    localToWorld(frame, lotRight, 0),
    localToWorld(frame, lotRight, backZ),
    localToWorld(frame, lotLeft, backZ),
  ];
  return {
    id: `${settlement.id}:${side > 0 ? 'r' : 'l'}${context.index}`,
    settlement: settlement.id,
    lakeId: settlement.lakeId,
    meters,
    side,
    setback,
    building,
    props,
    paving: pavings,
    yard,
  };
}

/** The lots of one side of a settlement, in order along the road. */
function sideLots(settlement: Settlement, side: 1 | -1, placed: Placed): RoadsideLot[] {
  const plan = STYLES[settlement.style];
  const random = createRandom(settlement.seed * 2 + (side > 0 ? 1 : 0));
  const lots: RoadsideLot[] = [];
  const opening = plan.opening?.[side] ?? [];
  let meters = settlement.from + random() * plan.gap[0];
  let index = 0;
  while (meters < settlement.to) {
    const model = opening[index] ?? pick(plan.houses, random());
    const draw = drawLot(plan, model, random);
    const frontage = frontageOf(draw);
    if (meters + frontage > settlement.to) break;
    const lot = buildLot({ settlement, plan, side, index, placed }, draw, meters + frontage / 2);
    if (lot === undefined) {
      meters += RETRY_METERS;
      continue;
    }
    lots.push(lot);
    index += 1;
    meters += frontage + draw.gap;
  }
  return lots;
}

interface Built {
  readonly lots: readonly RoadsideLot[];
}

let built: Built | undefined;

function build(): Built {
  if (built !== undefined) return built;
  const placed = new Placed();
  const lots: RoadsideLot[] = [];
  for (const settlement of SETTLEMENTS) {
    for (const side of settlement.sides) lots.push(...sideLots(settlement, side, placed));
  }
  built = { lots };
  return built;
}

/** Every lot along the roads, settlement by settlement. */
export function roadsideLots(): readonly RoadsideLot[] {
  return build().lots;
}

/**
 * The heading that turns the ornate street lamp (`lamp-post`), whose arm is its +X, so the arm
 * reaches where a lamp pose faces (`roadsideLampPose`, `LAMP_POSES`: their +Z).
 */
export function ornateLampHeading(poseHeading: number): number {
  const reach = forwardOf(poseHeading);
  return Math.atan2(-reach.z, reach.x);
}

let townLamps: readonly LotPiece[] | undefined;

/**
 * Town's own street lamps (`LAMP_POSES`: round the square and along its four streets) as the
 * lots' ornate lamp, so every lamp of Town's core is of one style; the roads out of Town keep
 * the plain road lamp (`lampPosts`). Drawn with the lots' lamps (`RoadsideLots`); they collide
 * as Town's lamps do (`townFurnitureColliders`). Town's ground is level at 0.
 */
export function townLampPieces(): readonly LotPiece[] {
  townLamps ??= LAMP_POSES.map((pose) => {
    const turned = { x: pose.x, z: pose.z, heading: ornateLampHeading(pose.heading) };
    return {
      model: 'lamp-post' as const,
      x: pose.x,
      y: 0,
      z: pose.z,
      heading: turned.heading,
      scale: 1,
      outline: pieceOutline('lamp-post', turned, 1),
    };
  });
  return townLamps;
}

let pieces: readonly LotPiece[] | undefined;

/** Every model standing on the lots: buildings and props. */
export function roadsidePieces(): readonly LotPiece[] {
  pieces ??= roadsideLots().flatMap((lot) => [lot.building, ...lot.props]);
  return pieces;
}

/** The outlines of the lots' buildings on the ground, for the maps. */
export function roadsideFootprints(): Place[][] {
  return roadsideLots().map((lot) => lot.building.outline.map((point) => ({ ...point })));
}

// The yards kept free of scattered trees and rocks.

/** Scattered props keep this much room from a lot's yard and pieces. */
const SCATTER_MARGIN_METERS = 1;

let clearGrid: ObstacleGrid | undefined;

function yardGrid(): ObstacleGrid {
  if (clearGrid !== undefined) return clearGrid;
  const grid = new ObstacleGrid();
  for (const lot of roadsideLots()) {
    grid.add(obstacle(lot.yard));
    for (const piece of [lot.building, ...lot.props]) grid.add(obstacle(piece.outline));
  }
  clearGrid = grid;
  return grid;
}

/**
 * True when a body of `radius` at a point keeps clear of every lot's yard and of every piece of
 * the settlements: the scatter grows no tree or rock there.
 */
export function clearOfLots(x: number, z: number, radius: number): boolean {
  const reach = radius + SCATTER_MARGIN_METERS;
  const extent = { minX: x - reach, maxX: x + reach, minZ: z - reach, maxZ: z + reach };
  const near = yardGrid().near(extent, 0);
  if (near.length === 0) return true;
  const body = disc(x, z, reach);
  for (const item of near) {
    if (
      item.extent.minX > extent.maxX ||
      item.extent.maxX < extent.minX ||
      item.extent.minZ > extent.maxZ ||
      item.extent.maxZ < extent.minZ
    ) {
      continue;
    }
    if (outlineGap(body, item.outline) <= 0) return false;
  }
  return true;
}
