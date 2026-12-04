import type { LakeId, LocationId, SectionPoint } from '@deeppull/game-data';

import { bridgeCreekDeck, type BridgeDeck } from '../../state/location-store.ts';
import { worldToFrame } from '../locations/location-data.ts';
import { creekGaps, roadSurfaceHeight } from '../terrain/road-surface.ts';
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

/** The placeholder bridge deck lies level with the road. */
const BRIDGE_DECK_HEIGHT = 0;
/** A wheel this close to the center line of the bridge is on the deck. */
const BRIDGE_HALF_WIDTH = BRIDGE_ROAD_METERS / 2 + 0.5;

/**
 * Height of the road over the bridge span at `toward` meters along it from the middle of the
 * span. While the Bridge Creek location is in the scene the road follows its ground and bridge,
 * as the asset pipeline measured them along the road's center line (`profile`, the layout's
 * `span.profile`: the location stands the old bridge on plinths 1.39 m above the meadow and
 * eases the road up to it over its approaches); between two samples the height is interpolated,
 * and past the ends it keeps the end's height. Without a profile the placeholder bridge lies
 * level with the road.
 */
export function bridgeDeckHeight(
  toward: number,
  profile: readonly SectionPoint[] | undefined,
): number {
  const first = profile?.[0];
  const last = profile?.at(-1);
  if (profile === undefined || first === undefined || last === undefined) {
    return BRIDGE_DECK_HEIGHT;
  }
  if (toward <= first[0]) return first[1];
  if (toward >= last[0]) return last[1];
  // The samples are evenly spaced, but a search keeps this right for any profile.
  let low = 0;
  let high = profile.length - 1;
  while (high - low > 1) {
    const middle = (low + high) >> 1;
    if ((profile[middle]?.[0] ?? 0) <= toward) low = middle;
    else high = middle;
  }
  const [t0, u0] = profile[low] ?? first;
  const [t1, u1] = profile[high] ?? last;
  return t1 === t0 ? Math.max(u0, u1) : u0 + ((u1 - u0) * (toward - t0)) / (t1 - t0);
}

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
  /** Half the length of the span along the road, in road meters. */
  readonly half: number;
}

function bridgeSpans(): readonly Span[] {
  const spans: Span[] = [];
  for (const lakeId of [1, 2, 3, 4] as const satisfies readonly LakeId[]) {
    const bridge = bridgeOf(lakeId);
    if (bridge === undefined) continue;
    const a = pointAlong(lakeId, bridge.start);
    const b = pointAlong(lakeId, bridge.end);
    spans.push({ ax: a.x, az: a.z, bx: b.x, bz: b.z, half: (bridge.end - bridge.start) / 2 });
  }
  return spans;
}

const BRIDGES = bridgeSpans();

/** How far a point lies from a span's center line, and its share along the span. */
function onSpan(span: Span, x: number, z: number): { distance: number; share: number } {
  const dx = span.bx - span.ax;
  const dz = span.bz - span.az;
  const lengthSquared = dx * dx + dz * dz;
  const share =
    lengthSquared === 0
      ? 0
      : Math.min(1, Math.max(0, ((x - span.ax) * dx + (z - span.az) * dz) / lengthSquared));
  return { distance: Math.hypot(x - (span.ax + dx * share), z - (span.az + dz * share)), share };
}

/** No stretch of road is left out of the ribbon while the Bridge Creek location is away. */
const NO_GAPS = [] as const;

/**
 * Height of the surface a wheel rolls on: the drawn road ribbon a few centimeters above the
 * ground (`road-surface.ts`, the surface the road collider gives the wheel rays), the ground,
 * or the deck of the weight limited bridge and the approaches of the Bridge Creek location,
 * which span the creek. `deck` is the Bridge Creek location while it is in the scene (by
 * default the one the location store lists now), or undefined for the placeholder bridge level
 * with the road; while the location is in the scene, its approaches and bridge replace the
 * ribbon over the span.
 */
export function groundHeight(
  x: number,
  z: number,
  deck: BridgeDeck | undefined = bridgeCreekDeck(),
): number {
  const ground = Math.max(
    terrainHeight(x, z),
    roadSurfaceHeight(x, z, deck === undefined ? NO_GAPS : creekGaps()),
  );
  for (const span of BRIDGES) {
    const { distance, share } = onSpan(span, x, z);
    if (distance > BRIDGE_HALF_WIDTH) continue;
    const toward =
      deck === undefined ? (share * 2 - 1) * span.half : worldToFrame(deck.frame, x, z).toward;
    return Math.max(ground, bridgeDeckHeight(toward, deck?.profile));
  }
  return ground;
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
