import { LAKE_IDS, type LakeId, type LocationId } from '@deeppull/game-data';

import { TERRAIN_BOUNDS } from '../terrain/ground.ts';
import {
  LAKE_AREA_RADIUS_METERS,
  areaRadius,
  forwardOf,
  lakeSite,
  placeOf,
  type Place,
} from '../world-layout.ts';

/**
 * Where the player may walk on foot: the whole region, its roads, fields, and hills, except the
 * areas of the places the chain says the player is not at. The player's own place (Town, or the
 * lake the player traveled to) is open, and so is everything between the places: a walk out of
 * Town along a road goes on past the town edge, under the street lamps and into the valleys,
 * stopped only by what visibly stands there (trees, rocks, posts, buildings: their colliders).
 *
 * Another place's area stays closed on foot: its counters and its fishing act on chain only for
 * a player who traveled there (`travel`), so the walk keeps out of it instead of showing a place
 * where nothing works. It is closed to a player who walks up to it; one who is already inside
 * (out of the vehicle there) is never moved and walks out freely. The water of every lake is
 * kept off the same way. The land ends in the rim mountains past the region (`ground.ts`); the walk
 * stops on their slopes, well before the last terrain chunk. Pure; presentation only.
 */

/** The walk keeps this far outside the area of a place the player is not at, in meters. */
export const FOREIGN_AREA_MARGIN_METERS = 1;

/** The walk stops this far inside the last terrain of the rim mountains, in meters. */
export const WORLD_EDGE_INSET_METERS = 120;

/**
 * At its own lake the player walks on the location's ground (its colliders, its dry footing)
 * up to this far inside the edge of the lake area, and on the region's terrain beyond. The
 * location's ground reaches the edge of the area, so the walk changes ground where both exist.
 */
export const LOCATION_SEAM_METERS = 2;

const LOCATIONS: readonly LocationId[] = [0, 1, 2, 3, 4];

/** The walkable rectangle of the world: the terrain, short of its outer edge. */
export const WALK_BOUNDS = {
  minX: TERRAIN_BOUNDS.minX + WORLD_EDGE_INSET_METERS,
  maxX: TERRAIN_BOUNDS.maxX - WORLD_EDGE_INSET_METERS,
  minZ: TERRAIN_BOUNDS.minZ + WORLD_EDGE_INSET_METERS,
  maxZ: TERRAIN_BOUNDS.maxZ - WORLD_EDGE_INSET_METERS,
} as const;

/** The walk keeps this far from the water of a lake, in meters. */
export const WATER_MARGIN_METERS = 1;

/** A step of the walk after the limits: where it ends, and the closed place that stopped it. */
export interface WalkStep {
  readonly x: number;
  readonly z: number;
  /** The place whose closed area the step met, for the hint; undefined otherwise. */
  readonly closed: LocationId | undefined;
}

/**
 * A step that ended on an edge starts the next step there, a rounding error inside: the walk
 * counts as already inside a limit only past this depth, in meters.
 */
const EDGE_SLACK_METERS = 1e-6;

/**
 * True when `point` lies `slack` meters or more inside the closed area of `location` for a
 * player whose place is `area`.
 */
function insideClosed(area: LocationId, location: LocationId, point: Place, slack = 0): boolean {
  if (location === area) return false;
  const center = placeOf(location);
  const reach = areaRadius(location) + FOREIGN_AREA_MARGIN_METERS;
  return Math.hypot(point.x - center.x, point.z - center.z) < reach - slack;
}

/** One axis of the world's edge: no farther out than the edge, or than where the walk was. */
function edgeAxis(from: number, to: number, min: number, max: number): number {
  if (to > max) return Math.max(max, Math.min(to, from));
  if (to < min) return Math.min(min, Math.max(to, from));
  return to;
}

/** The water square of a lake in its own frame: along and across from its center. */
function waterFrame(lakeId: LakeId, point: Place) {
  const site = lakeSite(lakeId);
  const forward = forwardOf(site.heading);
  const dx = point.x - site.center.x;
  const dz = point.z - site.center.z;
  return {
    site,
    forward,
    along: dx * forward.x + dz * forward.z,
    // Right of the heading: (-forward.z, forward.x).
    across: -dx * forward.z + dz * forward.x,
    limit: site.size / 2 + WATER_MARGIN_METERS,
  };
}

/** True when `point` lies `slack` meters or more inside the water square of a lake. */
function inWater(lakeId: LakeId, point: Place, slack = 0): boolean {
  const { along, across, limit } = waterFrame(lakeId, point);
  return Math.abs(along) < limit - slack && Math.abs(across) < limit - slack;
}

/** `point` pushed out of a lake's water square by its nearest side. */
function outOfWater(lakeId: LakeId, point: Place): Place {
  const { site, forward, along, across, limit } = waterFrame(lakeId, point);
  const toAlong = limit - Math.abs(along);
  const toAcross = limit - Math.abs(across);
  const nextAlong = toAlong <= toAcross ? Math.sign(along || -1) * limit : along;
  const nextAcross = toAlong <= toAcross ? across : Math.sign(across || 1) * limit;
  return {
    x: site.center.x + forward.x * nextAlong - forward.z * nextAcross,
    z: site.center.z + forward.z * nextAlong + forward.x * nextAcross,
  };
}

/**
 * A step of the walk from `from` toward `to` for a player whose place is `area`: the world's
 * edge, the closed areas of the other places, and the water of the lakes stop it where it would
 * cross into them, and the step slides along that edge. Limits are only ever met from outside:
 * a player who already stands inside one (out of the vehicle inside a place the chain says the
 * player is not at, or put down on a dock) is never moved, walks freely there, and walks out.
 *
 * @param keepOffWater False on a location's own ground, whose docks and jetties stand over the
 *   water square and whose dry footing the walk keeps by its colliders instead.
 */
export function walkStep(area: LocationId, from: Place, to: Place, keepOffWater = true): WalkStep {
  let x = edgeAxis(from.x, to.x, WALK_BOUNDS.minX, WALK_BOUNDS.maxX);
  let z = edgeAxis(from.z, to.z, WALK_BOUNDS.minZ, WALK_BOUNDS.maxZ);
  let closed: LocationId | undefined;
  for (const location of LOCATIONS) {
    if (!insideClosed(area, location, { x, z })) continue;
    if (insideClosed(area, location, from, EDGE_SLACK_METERS)) continue;
    const center = placeOf(location);
    const reach = areaRadius(location) + FOREIGN_AREA_MARGIN_METERS;
    const dx = x - center.x;
    const dz = z - center.z;
    const distance = Math.hypot(dx, dz);
    // Out along the line from the center; from the center itself, out along +Z.
    x = center.x + (distance === 0 ? 0 : dx / distance) * reach;
    z = center.z + (distance === 0 ? 1 : dz / distance) * reach;
    closed = location;
  }
  // The water rule (`keepOffWater`, `inWater`, `outOfWater`) is separate from the closed areas
  // above and may be replaced on its own by wading and swimming; the closed areas stay.
  for (const lakeId of keepOffWater ? LAKE_IDS : []) {
    if (!inWater(lakeId, { x, z }) || inWater(lakeId, from, EDGE_SLACK_METERS)) continue;
    ({ x, z } = outOfWater(lakeId, { x, z }));
  }
  return { x, z, closed };
}

/**
 * True where a player whose place is `area` may walk to from outside: inside the world, outside
 * the closed areas of the other places, and off the water of the lakes.
 */
export function walkable(area: LocationId, point: Place): boolean {
  const inWorld =
    point.x >= WALK_BOUNDS.minX &&
    point.x <= WALK_BOUNDS.maxX &&
    point.z >= WALK_BOUNDS.minZ &&
    point.z <= WALK_BOUNDS.maxZ;
  return (
    inWorld &&
    LOCATIONS.every((location) => !insideClosed(area, location, point)) &&
    LAKE_IDS.every((lakeId) => !inWater(lakeId, point))
  );
}

/**
 * True when a player at its own lake stands on the location's ground there, so the walk meets
 * the location's colliders and keeps to dry footing; false in Town and out in the region.
 */
export function onLocationGround(area: LocationId, point: Place): boolean {
  if (area === 0) return false;
  const center = placeOf(area);
  return (
    Math.hypot(point.x - center.x, point.z - center.z) <
    LAKE_AREA_RADIUS_METERS - LOCATION_SEAM_METERS
  );
}
