import { LAKE_IDS, type LakeId } from '@deeppull/game-data';

import {
  REGION_BOUNDS,
  forwardOf,
  lakeSite,
  terrainHeight,
  type RegionBounds,
} from '../world-layout.ts';
import { patchNoise } from './noise.ts';
import { smoothstep } from './random.ts';

/**
 * The ground the terrain chunks draw and collide with. Inside `REGION_BOUNDS` it is exactly
 * `terrainHeight` of the layout. Past the region the land keeps going for `EDGE_METERS` and
 * rises into a rim of mountains, so the view never ends at the edge of the world and a vehicle
 * that leaves the region meets a slope instead of a void.
 */

/** How far the land runs past `REGION_BOUNDS` on every side. */
export const EDGE_METERS = 640;

/** The land that has terrain chunks. */
export const TERRAIN_BOUNDS: RegionBounds = {
  minX: REGION_BOUNDS.minX - EDGE_METERS,
  maxX: REGION_BOUNDS.maxX + EDGE_METERS,
  minZ: REGION_BOUNDS.minZ - EDGE_METERS,
  maxZ: REGION_BOUNDS.maxZ + EDGE_METERS,
};

/** Height of the mountains of the rim, at most. */
const RIM_METERS = 78;
/** Over this distance past the region the rim rises to its full height. */
const RIM_RISE_METERS = 380;
const RIM_SEED = 0x41b;

/** How far a point lies outside `REGION_BOUNDS`, 0 inside. */
export function outsideRegion(x: number, z: number): number {
  const dx = Math.max(REGION_BOUNDS.minX - x, 0, x - REGION_BOUNDS.maxX);
  const dz = Math.max(REGION_BOUNDS.minZ - z, 0, z - REGION_BOUNDS.maxZ);
  return Math.hypot(dx, dz);
}

/** The rise of the rim mountains at a point: 0 inside the region. */
export function rimHeight(x: number, z: number): number {
  const outside = outsideRegion(x, z);
  if (outside <= 0) return 0;
  const ridge = 0.45 + 0.75 * patchNoise(x, z, 210, RIM_SEED);
  return RIM_METERS * smoothstep(0, RIM_RISE_METERS, outside) * ridge;
}

/** Height of the ground at a point: `terrainHeight`, plus the rim outside the region. */
export function groundHeight(x: number, z: number): number {
  return terrainHeight(x, z) + rimHeight(x, z);
}

/** Where a point lies against the water square of the nearest lake. */
export interface ShoreSample {
  readonly lakeId: LakeId;
  /** Meters outside the water square, 0 on or inside it. */
  readonly outside: number;
  /** Meters inside the water square, 0 on or outside it. */
  readonly inside: number;
  /** Lake coordinates: across from left to right as seen from the near shore, along toward the far shore. */
  readonly across: number;
  readonly along: number;
}

/** Points farther than this outside every water square have no shore. */
export const SHORE_REACH_METERS = 40;

/** The water squares, with what `shoreAt` needs computed once. */
const WATERS = LAKE_IDS.map((lakeId) => {
  const site = lakeSite(lakeId);
  const forward = forwardOf(site.heading);
  const half = site.size / 2;
  return {
    lakeId,
    x: site.center.x,
    z: site.center.z,
    half,
    forwardX: forward.x,
    forwardZ: forward.z,
    // A square's corner lies at most `half * sqrt(2)` from its center in x and z.
    reach: half * Math.SQRT2 + SHORE_REACH_METERS,
  };
});

/** True when a box of the ground lies within `SHORE_REACH_METERS` of some water square. */
export function nearAnyShore(minX: number, minZ: number, maxX: number, maxZ: number): boolean {
  return WATERS.some(
    (water) =>
      water.x + water.reach >= minX &&
      water.x - water.reach <= maxX &&
      water.z + water.reach >= minZ &&
      water.z - water.reach <= maxZ,
  );
}

/**
 * The lake whose water square is within `SHORE_REACH_METERS` of a point, and where the point
 * lies against it; undefined far from every lake.
 */
export function shoreAt(x: number, z: number): ShoreSample | undefined {
  for (const water of WATERS) {
    const dx = x - water.x;
    const dz = z - water.z;
    if (Math.abs(dx) > water.reach || Math.abs(dz) > water.reach) continue;
    const { half, forwardX, forwardZ, lakeId } = water;
    // Right of the heading is (-forward.z, forward.x).
    const across = -dx * forwardZ + dz * forwardX;
    const along = dx * forwardX + dz * forwardZ;
    const outside = Math.hypot(
      Math.max(Math.abs(across) - half, 0),
      Math.max(Math.abs(along) - half, 0),
    );
    if (outside > SHORE_REACH_METERS) continue;
    const inside = outside > 0 ? 0 : Math.min(half - Math.abs(across), half - Math.abs(along));
    return { lakeId, outside, inside, across, along };
  }
  return undefined;
}
