import type { LakeId, LocationId } from '@deeppull/game-data';

import {
  BRIDGE_ROAD_METERS,
  bridgeOf,
  lakeSite,
  pointAlong,
  roadLength,
  roadOf,
  terrainHeight,
  tripLength,
  tripPoint,
  type Place,
  type Pose,
} from '../world-layout.ts';

/**
 * Where vehicles stand and drive: the route of a trip through the town junction, the ground
 * under a wheel, and the places where a vehicle parks. Pure and deterministic, built on
 * `world-layout.ts`.
 */

/** A pose on the ground with its height and the slope it stands on. */
export interface GroundPose extends Pose {
  readonly y: number;
  /** Nose up is positive, in radians. */
  readonly pitch: number;
}

/** Where the vehicle waits in Town: beside the junction, between the east and south roads. */
export const TOWN_PARKING: Pose = { x: 9, z: 9, heading: Math.PI };

/**
 * How far into the road a vehicle waits while `travel` is pending: clear of the junction in
 * Town, and turned toward Town at a lake.
 */
export const DEPARTURE_OFFSET_METERS = 6;

/** The bridge deck lies level with the road (`terrainHeight` keeps the deck at 0). */
const BRIDGE_DECK_HEIGHT = 0;
/** A wheel this close to the center line of the bridge is on the deck. */
const BRIDGE_HALF_WIDTH = BRIDGE_ROAD_METERS / 2 + 0.5;

/** Where a vehicle parks at a place: beside the junction, or at the end of the lake's road. */
export function parkingPose(location: LocationId): Pose {
  return location === 0 ? TOWN_PARKING : lakeSite(location).landing;
}

/** Where a vehicle waits for its `travel` to be mined: at the start of the route. */
export function departurePose(from: LocationId, to: LocationId, tow: boolean): Pose {
  // A tow starts where the vehicle stands, so that the tow truck takes it from there.
  return tripPoint(from, to, tow ? 0 : DEPARTURE_OFFSET_METERS);
}

interface Span {
  readonly ax: number;
  readonly az: number;
  readonly bx: number;
  readonly bz: number;
}

function bridgeSpans(): readonly Span[] {
  const spans: Span[] = [];
  for (const lakeId of [1, 2, 3, 4] as const satisfies readonly LakeId[]) {
    const bridge = bridgeOf(lakeId);
    if (bridge === undefined) continue;
    const a = pointAlong(lakeId, bridge.start);
    const b = pointAlong(lakeId, bridge.end);
    spans.push({ ax: a.x, az: a.z, bx: b.x, bz: b.z });
  }
  return spans;
}

const BRIDGES = bridgeSpans();

function distanceToSpan(span: Span, x: number, z: number): number {
  const dx = span.bx - span.ax;
  const dz = span.bz - span.az;
  const lengthSquared = dx * dx + dz * dz;
  const share =
    lengthSquared === 0
      ? 0
      : Math.min(1, Math.max(0, ((x - span.ax) * dx + (z - span.az) * dz) / lengthSquared));
  return Math.hypot(x - (span.ax + dx * share), z - (span.az + dz * share));
}

/**
 * Height of the surface a wheel rolls on: the ground, or the deck of the weight limited bridge,
 * which spans the creek that `terrainHeight` cuts under it.
 */
export function groundHeight(x: number, z: number): number {
  for (const span of BRIDGES) {
    if (distanceToSpan(span, x, z) <= BRIDGE_HALF_WIDTH) return BRIDGE_DECK_HEIGHT;
  }
  return terrainHeight(x, z);
}

/**
 * The pose `meters` into a trip, on the ground: on the route through the junction, facing the
 * way of travel, at the height of the road, tilted along the slope over the wheelbase.
 */
export function routePlacement(
  from: LocationId,
  to: LocationId,
  meters: number,
  wheelbaseMeters: number,
): GroundPose {
  const pose = tripPoint(from, to, meters);
  const half = wheelbaseMeters / 2;
  const front = tripPoint(from, to, meters + half);
  const back = tripPoint(from, to, meters - half);
  const span = Math.max(Math.hypot(front.x - back.x, front.z - back.z), 1e-6);
  return {
    ...pose,
    y: groundHeight(pose.x, pose.z),
    pitch: Math.atan2(groundHeight(front.x, front.z) - groundHeight(back.x, back.z), span),
  };
}

/** A pose standing level on the ground where it is. */
export function onGround(pose: Pose): GroundPose {
  return { ...pose, y: groundHeight(pose.x, pose.z), pitch: 0 };
}

/**
 * How far into the trip the route point nearest to a place lies, in meters from the start.
 * The route is the road of `from` back to the junction, then the road of `to`.
 */
export function nearestRouteMeters(from: LocationId, to: LocationId, place: Place): number {
  if (from === to) return 0;
  const firstLeg = from === 0 ? 0 : roadLength(from);
  let best = Infinity;
  let bestMeters = 0;
  const search = (lakeId: LakeId, toTrip: (roadMeters: number) => number): void => {
    const road = roadOf(lakeId);
    for (let index = 0; index < road.length - 1; index += 1) {
      const a = road[index];
      const b = road[index + 1];
      if (a === undefined || b === undefined) continue;
      const dx = b.x - a.x;
      const dz = b.z - a.z;
      const lengthSquared = dx * dx + dz * dz;
      const share =
        lengthSquared === 0
          ? 0
          : Math.min(1, Math.max(0, ((place.x - a.x) * dx + (place.z - a.z) * dz) / lengthSquared));
      const ex = a.x + dx * share - place.x;
      const ez = a.z + dz * share - place.z;
      const distanceSquared = ex * ex + ez * ez;
      if (distanceSquared < best) {
        best = distanceSquared;
        bestMeters = toTrip(a.meters + (b.meters - a.meters) * share);
      }
    }
  };
  if (from !== 0) search(from, (roadMeters) => firstLeg - roadMeters);
  if (to !== 0) search(to, (roadMeters) => firstLeg + roadMeters);
  return Math.min(tripLength(from, to), Math.max(0, bestMeters));
}

/** The heading a rotation faces: the yaw of its local +Z axis. */
export function headingOfRotation(q: {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly w: number;
}): number {
  const forwardX = 2 * (q.x * q.z + q.w * q.y);
  const forwardZ = 1 - 2 * (q.x * q.x + q.y * q.y);
  return Math.atan2(forwardX, forwardZ);
}

/** How upright a rotation stands: the height of its local +Y axis, 1 upright, -1 on its roof. */
export function uprightOfRotation(q: {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly w: number;
}): number {
  return 1 - 2 * (q.x * q.x + q.z * q.z);
}
