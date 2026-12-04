import { SETTLEMENTS } from '../placement/settlements.ts';
import type { Quality } from '../quality.ts';
import { areaAt } from '../world-layout.ts';
import type { CarState } from './car-brain.ts';
import {
  STOP_LINE_METERS,
  createEdgePoint,
  createProjection,
  pointOnEdge,
  projectOnEdge,
  valueOnEdge,
  type TrafficNetwork,
} from './traffic-network.ts';

/**
 * How many ambient cars drive near the player and where new ones come from (presentation only):
 * the busier the place, the more cars (Town most, a settlement fewer, the open road a few, a
 * lake hardly any), up to a cap per quality preset. Cars appear and go only out of the camera's
 * view, within `TRAFFIC_RADIUS_METERS` of the player, never on the junction, the bridge, or
 * close behind another car. Pure: the scene hands in the camera and a random source.
 */

/** Cars drive within this distance of the player, in meters. */
export const TRAFFIC_RADIUS_METERS = 250;
/** A car farther than this from the player goes, in meters. */
export const DESPAWN_METERS = 290;
/** A new car appears at least this far from the player, in meters. */
export const SPAWN_MIN_METERS = 70;
/** A new car keeps this far from every other car, in meters. */
const SPAWN_SPACING_METERS = 30;
/** Half the camera's view across, plus a margin, radians: outside it a point is unseen. */
export const VIEW_HALF_ANGLE = 0.95;

/** The most cars at once, per quality preset. */
export const TRAFFIC_CAP: Readonly<Record<Quality, number>> = { low: 4, medium: 6, high: 8 };

/** Share of the cap by place: Town, a settlement, the open road, a lake's area. */
export const TRAFFIC_DENSITY = { town: 1, settlement: 0.7, road: 0.4, lake: 0.15 } as const;

/** Where the camera is and the way it looks, on the ground. */
export interface ViewPoint {
  readonly x: number;
  readonly z: number;
  /** The horizontal direction the camera looks along (need not be unit length). */
  readonly forwardX: number;
  readonly forwardZ: number;
}

/**
 * True when a body of `radius` at a point on the ground is outside the camera's view, whatever
 * its distance: cars appear and go only where nobody looks (past `DESPAWN_METERS` a car goes
 * anyway, a few pixels deep in the fog).
 */
export function outOfView(view: ViewPoint, x: number, z: number, radius = 3): boolean {
  const dx = x - view.x;
  const dz = z - view.z;
  const distance = Math.hypot(dx, dz);
  if (distance < radius + 2) return false;
  const forward = Math.hypot(view.forwardX, view.forwardZ);
  if (forward < 1e-6) return false;
  const cos = (dx * view.forwardX + dz * view.forwardZ) / (distance * forward);
  // The angle a body of `radius` takes up widens the view a little.
  const angle = Math.acos(Math.max(-1, Math.min(1, cos))) - Math.atan2(radius, distance);
  return angle > VIEW_HALF_ANGLE;
}

const PROJECTION = createProjection();
const POINT = createEdgePoint();

/** The kind of place a point lies in, for how busy its roads and verges are. */
export type PlaceKind = 'town' | 'settlement' | 'road' | 'lake' | 'wild';

/**
 * The kind of place at (`x`, `z`): Town's area, a lake's area, a settlement's stretch of road
 * (with 60 m either side), the open road within `TRAFFIC_RADIUS_METERS` of a lane, or the wild.
 */
export function placeKind(network: TrafficNetwork, x: number, z: number): PlaceKind {
  const area = areaAt(x, z);
  if (area === 0) return 'town';
  if (area !== undefined) return 'lake';
  // The nearest lane: its road and how far along it the point lies.
  let bestDistance = Infinity;
  let bestRoad = 0;
  let bestMeters = 0;
  for (const { out } of network.lanes) {
    const edge = network.edges[out];
    if (edge === undefined) continue;
    projectOnEdge(edge, x, z, PROJECTION);
    const s = Math.min(Math.max(PROJECTION.s, 0), edge.length);
    pointOnEdge(edge, s, POINT, PROJECTION.segment);
    const distance = Math.hypot(POINT.x - x, POINT.z - z);
    if (distance < bestDistance) {
      bestDistance = distance;
      bestRoad = edge.lakeId;
      bestMeters = valueOnEdge(edge, edge.roadMeters, s, PROJECTION.segment);
    }
  }
  if (bestDistance > TRAFFIC_RADIUS_METERS) return 'wild';
  const settled = SETTLEMENTS.some(
    (settlement) =>
      settlement.lakeId === bestRoad &&
      bestMeters >= settlement.from - 60 &&
      bestMeters <= settlement.to + 60,
  );
  return settled ? 'settlement' : 'road';
}

/** Share of the cap for the place at (`x`, `z`). */
export function trafficDensity(network: TrafficNetwork, x: number, z: number): number {
  const kind = placeKind(network, x, z);
  return kind === 'wild' ? 0 : TRAFFIC_DENSITY[kind];
}

/** How many cars should drive around the player now. */
export function trafficTarget(
  network: TrafficNetwork,
  x: number,
  z: number,
  quality: Quality,
): number {
  const density = trafficDensity(network, x, z);
  if (density <= 0) return 0;
  return Math.max(1, Math.round(TRAFFIC_CAP[quality] * density));
}

/** A place for a new car: a lane and meters along it, and how fast it drives in. */
export interface SpawnSpot {
  readonly edge: number;
  readonly s: number;
  readonly speed: number;
}

/**
 * A place for a new car near the player (`focus`), out of the camera's view, on a lane away
 * from the junction, the bridge, and the other cars; undefined when the tries find none.
 */
export function findSpawn(
  network: TrafficNetwork,
  focus: { readonly x: number; readonly z: number },
  view: ViewPoint,
  cars: readonly CarState[],
  random: () => number,
  tries = 12,
): SpawnSpot | undefined {
  // The lanes that pass near the player, and where along them the player is.
  const near: { edge: number; s: number }[] = [];
  for (const edge of network.edges) {
    if (edge.kind !== 'lane') continue;
    projectOnEdge(edge, focus.x, focus.z, PROJECTION);
    const s = Math.min(Math.max(PROJECTION.s, 0), edge.length);
    pointOnEdge(edge, s, POINT, PROJECTION.segment);
    if (Math.hypot(POINT.x - focus.x, POINT.z - focus.z) < TRAFFIC_RADIUS_METERS) {
      near.push({ edge: edge.id, s });
    }
  }
  if (near.length === 0) return undefined;
  for (let attempt = 0; attempt < tries; attempt += 1) {
    const pick = near[Math.min(near.length - 1, Math.floor(random() * near.length))];
    if (pick === undefined) continue;
    const edge = network.edges[pick.edge];
    if (edge === undefined) continue;
    const s = pick.s + (random() * 2 - 1) * TRAFFIC_RADIUS_METERS;
    // Clear of the junction at the lane's start and end, and of the lane's turning point.
    if (s < STOP_LINE_METERS + 8 || s > edge.length - 30) continue;
    if (edge.zone !== undefined && s > edge.zone.start - 40 && s < edge.zone.end + 10) continue;
    pointOnEdge(edge, s, POINT);
    const distance = Math.hypot(POINT.x - focus.x, POINT.z - focus.z);
    if (distance < SPAWN_MIN_METERS || distance > TRAFFIC_RADIUS_METERS) continue;
    if (!outOfView(view, POINT.x, POINT.z)) continue;
    let crowded = false;
    for (const car of cars) {
      if (!car.active) continue;
      if (Math.hypot(car.x - POINT.x, car.z - POINT.z) < SPAWN_SPACING_METERS) crowded = true;
    }
    if (crowded) continue;
    const limit = valueOnEdge(edge, edge.limits, s);
    return { edge: edge.id, s, speed: limit * 0.8 };
  }
  return undefined;
}

/**
 * True when a car should go: too far from the player, or out of view and stuck (a wreck, a car
 * held for long) far enough away that nobody sees it vanish.
 */
export function shouldDespawn(
  car: CarState,
  focus: { readonly x: number; readonly z: number },
  view: ViewPoint,
  surplus: boolean,
): boolean {
  const distance = Math.hypot(car.x - focus.x, car.z - focus.z);
  if (distance > DESPAWN_METERS) return true;
  const unseen = outOfView(view, car.x, car.z, car.spec.halfLength);
  if (!unseen) return false;
  if (car.mode === 'crash' && distance > 40) return true;
  if (car.blockedFor > 20 && distance > 80) return true;
  // More cars than the place wants (the player drove from Town into the fields).
  return surplus && distance > 120;
}
