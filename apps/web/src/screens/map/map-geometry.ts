import { LAKE_IDS, type LakeId } from '@deeppull/game-data';

import {
  SQUARE_RADIUS_METERS,
  TOWN_BUILDINGS,
  footprintCorners,
} from '../../scenes/town/town-layout.ts';
import { frameToWorld, lakeFrame, type FramePoint } from '../../systems/locations/location-data.ts';
import { roadsideFootprints } from '../../systems/placement/roadside-lots.ts';
import {
  LAKE_SIZE_METERS,
  REGION_BOUNDS,
  bridgeOf,
  channelCorridors,
  placeOf,
  roadOf,
  type Place,
  type RegionBounds,
} from '../../systems/world-layout.ts';

/**
 * What the maps draw, in world meters: the roads with their widths, the water of the lakes and
 * channels, the paved square, and the footprints of Town's buildings. Built from the same
 * layout the 3D world is built from (`world-layout.ts`, `town-layout.ts`, and the shipped
 * layouts of the lake locations), so the map matches the world. Pure: the canvas side turns it
 * into paths once (`map-art.ts`).
 */

/** A stretch of road of one width, as a line. */
export interface RoadRun {
  readonly points: readonly Place[];
  /** Width of the surface in meters. */
  readonly width: number;
  /** True on the weight limited bridge. */
  readonly bridge: boolean;
}

export interface MapGeometry {
  readonly roads: readonly RoadRun[];
  /** Closed outlines of water: lakes, the City River, and the creek under the bridge. */
  readonly water: readonly (readonly Place[])[];
  /** Closed outlines of the buildings of Town. */
  readonly buildings: readonly (readonly Place[])[];
  /** The paved square around the junction. */
  readonly square: { readonly x: number; readonly z: number; readonly radius: number };
}

/** The land a map shows: the region and a strip of the hills around it. */
export const MAP_BOUNDS: RegionBounds = {
  minX: REGION_BOUNDS.minX - 200,
  maxX: REGION_BOUNDS.maxX + 200,
  minZ: REGION_BOUNDS.minZ - 200,
  maxZ: REGION_BOUNDS.maxZ + 200,
};

/** Water of the City River across its channel, in the lake's frame, without its layout. */
const RIVER_WATER: readonly [number, number] = [-19, 22];
/** Water of the creek across its channel: the middle of its 6 meter bed. */
const CREEK_WATER: readonly [number, number] = [-2.5, 2.5];

/** Widths that differ less than this draw as one run. */
const WIDTH_STEP_METERS = 0.5;

/** The roads cut into runs of one width, the bridge apart. */
export function roadRuns(): RoadRun[] {
  const runs: RoadRun[] = [];
  for (const lakeId of LAKE_IDS) {
    const road = roadOf(lakeId);
    const bridge = bridgeOf(lakeId);
    let points: Place[] = [];
    let width = 0;
    let onBridge = false;
    for (const point of road) {
      const here =
        bridge !== undefined && point.meters >= bridge.start && point.meters <= bridge.end;
      const rounded = Math.round(point.width / WIDTH_STEP_METERS) * WIDTH_STEP_METERS;
      if (points.length > 0 && (rounded !== width || here !== onBridge)) {
        // The next run starts where this one ends, so the line has no gap.
        points.push(point);
        runs.push({ points, width, bridge: onBridge });
        points = [];
      }
      if (points.length === 0) {
        width = rounded;
        onBridge = here;
      }
      points.push(point);
    }
    if (points.length > 1) runs.push({ points, width, bridge: onBridge });
  }
  return runs;
}

/** The water square of a lake site, in its frame: the fishing grid. */
function squareOutline(size: number): FramePoint[] {
  const half = size / 2;
  return [
    [-half, -half],
    [half, -half],
    [half, half],
    [-half, half],
  ];
}

/** A band along the `across` axis of a channel's frame, from `toward[0]` to `toward[1]`. */
function bandOutline(
  origin: Place,
  heading: number,
  halfLength: number,
  toward: readonly [number, number],
): Place[] {
  const frame = { origin, heading };
  return [
    frameToWorld(frame, -halfLength, toward[0]),
    frameToWorld(frame, halfLength, toward[0]),
    frameToWorld(frame, halfLength, toward[1]),
    frameToWorld(frame, -halfLength, toward[1]),
  ];
}

/**
 * The water outlines of the region. `outlines` holds the shipped water outline of each lake
 * location that is loaded, in its frame; a lake without one shows its water square.
 */
export function waterOutlines(outlines: ReadonlyMap<LakeId, readonly FramePoint[]>): Place[][] {
  const water: Place[][] = LAKE_IDS.map((lakeId) => {
    const frame = lakeFrame(lakeId);
    const outline = outlines.get(lakeId) ?? squareOutline(LAKE_SIZE_METERS);
    return outline.map(([across, toward]) => frameToWorld(frame, across, toward));
  });
  const river = outlines.get(3);
  const riverWater: readonly [number, number] =
    river === undefined
      ? RIVER_WATER
      : [
          Math.min(...river.map(([, toward]) => toward)),
          Math.max(...river.map(([, toward]) => toward)),
        ];
  for (const corridor of channelCorridors()) {
    water.push(
      bandOutline(
        corridor.origin,
        corridor.heading,
        corridor.halfLength,
        corridor.id === 'river' ? riverWater : CREEK_WATER,
      ),
    );
  }
  return water;
}

/**
 * Every building footprint the maps draw, as closed outlines in world meters. This is the one
 * source of buildings for both maps: buildings that a generator places along the roads belong
 * here too, read from that generator (never copied into a list), so the map always shows what
 * the world builds.
 */
export function buildingFootprints(): Place[][] {
  return [...TOWN_BUILDINGS.map((building) => footprintCorners(building)), ...roadsideFootprints()];
}

/** Everything a map draws. */
export function mapGeometry(outlines: ReadonlyMap<LakeId, readonly FramePoint[]>): MapGeometry {
  const town = placeOf(0);
  return {
    roads: roadRuns(),
    water: waterOutlines(outlines),
    buildings: buildingFootprints(),
    square: { x: town.x, z: town.z, radius: SQUARE_RADIUS_METERS },
  };
}
