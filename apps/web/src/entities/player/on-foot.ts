import type { LAKE_IDS } from '@deeppull/game-data';
import { type LocationId } from '@deeppull/game-data';

import { TOWN_SPAWN } from '../../scenes/town/town-layout.ts';
import type { MoveAxes } from '../../systems/input/input.ts';
import {
  LAKE_AREA_RADIUS_METERS,
  TOWN_RADIUS_METERS,
  forwardOf,
  headingOf,
  lakeSite,
  placeOf,
  type Place,
  type Pose,
} from '../../systems/world-layout.ts';

/**
 * How the player moves on foot (open world plan ruling 4): walking relative to the camera, the
 * spot where the player stands up in an area, and the ground the player may walk on. Pure math
 * for the on foot rig; presentation only.
 */

/** Walking speed in meters per second. */
export const WALK_SPEED = 3.4;
/**
 * How fast the player picks up speed and loses it, in meters per second squared: from standing
 * to `WALK_SPEED` in about a quarter of a second, and to a stop a little faster. The figure
 * passes through the walk as it sets off and stops, instead of jumping into the jog.
 */
export const WALK_ACCELERATION = 13;
export const WALK_DECELERATION = 18;
/** How fast the figure turns to the way it walks, in radians per second. */
export const TURN_SPEED = 9;
/** Gravity on the player, in meters per second squared. */
export const GRAVITY = 9.81;
/** The capsule of the player: half the height of its straight part and its radius. */
export const CAPSULE_HALF_HEIGHT = 0.6;
export const CAPSULE_RADIUS = 0.3;
/** Height of the capsule's center above the feet. */
export const CAPSULE_CENTER = CAPSULE_HALF_HEIGHT + CAPSULE_RADIUS;

/** The player keeps this far inside the edge of an area, in meters. */
const AREA_MARGIN_METERS = 3;
/** The player keeps this far from the water of a lake, in meters. */
const WATER_MARGIN_METERS = 1;
/** Where the player stands up at a lake: beside the landing, toward the shore. */
const LANDING_SIDE_METERS = 3;
const LANDING_AHEAD_METERS = 2;

/** The unit vector to the right of a heading, for someone facing along it. */
export function rightOf(heading: number): Place {
  const forward = forwardOf(heading);
  return { x: -forward.z, z: forward.x };
}

/**
 * The ground velocity for the movement axes: forward is the way the camera looks. Diagonals are
 * not faster than straight lines.
 */
export function walkVelocity(axes: MoveAxes, cameraYaw: number, speed = WALK_SPEED): Place {
  const forward = forwardOf(cameraYaw);
  const right = rightOf(cameraYaw);
  let x = forward.x * axes.y + right.x * axes.x;
  let z = forward.z * axes.y + right.z * axes.x;
  const length = Math.hypot(x, z);
  if (length > 1) {
    x /= length;
    z /= length;
  }
  return { x: x * speed, z: z * speed };
}

/**
 * The ground velocity after `dt` seconds of speeding up or slowing down toward `target`: it
 * moves straight toward the target by at most the acceleration times `dt`, the deceleration
 * when the target is slower than the velocity now.
 */
export function approachVelocity(current: Place, target: Place, dt: number): Place {
  const dx = target.x - current.x;
  const dz = target.z - current.z;
  const gap = Math.hypot(dx, dz);
  const slowing = Math.hypot(target.x, target.z) < Math.hypot(current.x, current.z);
  const step = (slowing ? WALK_DECELERATION : WALK_ACCELERATION) * Math.max(0, dt);
  if (gap <= step || gap === 0) return { x: target.x, z: target.z };
  return { x: current.x + (dx / gap) * step, z: current.z + (dz / gap) * step };
}

/** The same angle in (-PI, PI]. */
export function wrapAngle(angle: number): number {
  return headingOf(Math.sin(angle), Math.cos(angle));
}

/** Turns `current` toward `target` by at most `maxStep` radians, the short way round. */
export function turnToward(current: number, target: number, maxStep: number): number {
  const gap = wrapAngle(target - current);
  if (Math.abs(gap) <= maxStep) return wrapAngle(target);
  return wrapAngle(current + Math.sign(gap) * maxStep);
}

/** Where the player stands up in an area. */
export function spawnPose(area: LocationId): Pose {
  if (area === 0) return TOWN_SPAWN;
  const site = lakeSite(area);
  const forward = forwardOf(site.heading);
  const right = rightOf(site.heading);
  return {
    x: site.landing.x + right.x * LANDING_SIDE_METERS + forward.x * LANDING_AHEAD_METERS,
    z: site.landing.z + right.z * LANDING_SIDE_METERS + forward.z * LANDING_AHEAD_METERS,
    heading: site.heading,
  };
}

/** Pushes a point out of the water square of a lake, to its nearest shore. */
function outOfWater(lakeId: (typeof LAKE_IDS)[number], point: Place): Place {
  const site = lakeSite(lakeId);
  const forward = forwardOf(site.heading);
  const right = rightOf(site.heading);
  const dx = point.x - site.center.x;
  const dz = point.z - site.center.z;
  const along = dx * forward.x + dz * forward.z;
  const across = dx * right.x + dz * right.z;
  const limit = site.size / 2 + WATER_MARGIN_METERS;
  if (Math.abs(along) >= limit || Math.abs(across) >= limit) return point;
  // Out by the side that is nearest.
  const toAlong = limit - Math.abs(along);
  const toAcross = limit - Math.abs(across);
  const nextAlong = toAlong <= toAcross ? Math.sign(along || -1) * limit : along;
  const nextAcross = toAlong <= toAcross ? across : Math.sign(across || 1) * limit;
  return {
    x: site.center.x + forward.x * nextAlong + right.x * nextAcross,
    z: site.center.z + forward.z * nextAlong + right.z * nextAcross,
  };
}

/**
 * The nearest point inside an area, a little short of its edge, so that nobody walks out along
 * a road.
 */
export function confineToArea(area: LocationId, point: Place): Place {
  const center = placeOf(area);
  const radius = (area === 0 ? TOWN_RADIUS_METERS : LAKE_AREA_RADIUS_METERS) - AREA_MARGIN_METERS;
  let { x, z } = point;
  const distance = Math.hypot(x - center.x, z - center.z);
  if (distance > radius) {
    x = center.x + ((x - center.x) / distance) * radius;
    z = center.z + ((z - center.z) / distance) * radius;
  }
  return { x, z };
}

/**
 * The nearest point of an area the player may walk on: inside the area, and never on the water
 * of a placeholder lake. A lake whose location is in the scene keeps the player on dry footing
 * by its own ground instead (`slideStep` in `systems/locations/location-data.ts`).
 */
export function confine(area: LocationId, point: Place): Place {
  const inside = confineToArea(area, point);
  return area === 0 ? inside : outOfWater(area, inside);
}
