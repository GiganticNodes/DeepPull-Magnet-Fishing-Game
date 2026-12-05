import { SETTLEMENTS } from '../placement/settlements.ts';
import type { Quality } from '../quality.ts';
import { areaAt } from '../world-layout.ts';
import { COMFORT_BRAKE, STOP_GAPS, type CarState, type Obstacle } from './car-brain.ts';
import {
  TRAFFIC_CAP,
  TRAFFIC_RADIUS_METERS,
  laneDensity,
  laneShares,
  wantedCars,
  type LaneShare,
} from './traffic-density.ts';
import {
  STOP_LINE_METERS,
  createEdgePoint,
  createProjection,
  pointOnEdge,
  projectOnEdge,
  valueOnEdge,
  type TrafficNetwork,
} from './traffic-network.ts';
import { RECOVER_SECONDS } from './traffic-unstick.ts';

/**
 * How many ambient cars drive near the player and where new ones come from (presentation only):
 * as many as the lanes around the player want (`traffic-density.ts`: Town's core most, the main
 * roads steady both ways, the country road a few), up to a cap per quality preset. New cars go
 * where their lane is short of its share, appear only where nobody sees them (out of the
 * camera's view, or behind a hill), at least `SPAWN_MIN_METERS` from the player, never on the
 * junction, the bridge, or inside the braking distance of another car in their lane. Pure: the
 * scene hands in the camera and a random source.
 */

export { TRAFFIC_CAP, TRAFFIC_RADIUS_METERS };

/** A car farther than this from the player goes, in meters. */
export const DESPAWN_METERS = 290;
/** A new car appears at least this far from the player, in meters. */
export const SPAWN_MIN_METERS = 70;
/** While the loading screen covers the world, a car may appear this near the player, in meters. */
export const COVERED_MIN_METERS = 18;
/** A new car keeps this far from every car of another lane, in meters. */
export const CROSS_SPACING_METERS = 12;
/** The longest car's half length, for the gaps along a lane, in meters. */
const LONGEST_HALF_METERS = 2.6;
/** Half the camera's view across, plus a margin, radians: outside it a point is unseen. */
export const VIEW_HALF_ANGLE = 0.95;

/** Share of the cap by place: Town, a settlement, the open road, a lake's area. */
export const TRAFFIC_DENSITY = { town: 1, settlement: 0.7, road: 0.4, lake: 0.15 } as const;

/** Where the camera is and the way it looks, on the ground. */
export interface ViewPoint {
  readonly x: number;
  readonly z: number;
  /** The camera's height, for the hills that hide a point (optional). */
  readonly y?: number;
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

/** How many cars should drive around the player now: the lanes' density, up to the cap. */
export function trafficTarget(
  network: TrafficNetwork,
  x: number,
  z: number,
  quality: Quality,
): number {
  return wantedCars(network, x, z, quality);
}

/** The ground between the camera and a point: hills that hide a car there. */
export type GroundHeight = (x: number, z: number) => number;

/** Samples of the line of sight to a point, and how high a car stands above its ground. */
const SIGHT_SAMPLES = 16;
const CAR_TOP_METERS = 1.6;
/** Ground this far above the line of sight hides what lies behind it, in meters. */
const SIGHT_MARGIN_METERS = 0.4;
/** A car closer than this is never taken as hidden by the ground, in meters. */
const SIGHT_MIN_METERS = 35;

/**
 * True when the ground rises between the camera (`view.y` above (`view.x`, `view.z`)) and the
 * roof of a car at (`x`, `z`): a hill or a bank hides it. False without the camera's height.
 */
export function hiddenByGround(
  view: ViewPoint,
  x: number,
  z: number,
  height: GroundHeight,
): boolean {
  if (view.y === undefined) return false;
  const distance = Math.hypot(x - view.x, z - view.z);
  if (distance < SIGHT_MIN_METERS) return false;
  const top = height(x, z) + CAR_TOP_METERS;
  for (let k = 1; k < SIGHT_SAMPLES; k += 1) {
    const share = k / SIGHT_SAMPLES;
    const sightY = view.y + (top - view.y) * share;
    const ground = height(view.x + (x - view.x) * share, view.z + (z - view.z) * share);
    if (ground > sightY + SIGHT_MARGIN_METERS) return true;
  }
  return false;
}

/** A place for a new car: a lane and meters along it, and how fast it drives in. */
export interface SpawnSpot {
  readonly edge: number;
  readonly s: number;
  readonly speed: number;
}

export interface SpawnOptions {
  /** True while the loading screen covers the world: a car may appear in view, nearer. */
  readonly covered?: boolean;
  /** The ground height, for spawns hidden behind a hill (needs `view.y`). */
  readonly height?: GroundHeight;
  /** The lanes around the focus (`laneShares`), when the caller has them already. */
  readonly shares?: readonly LaneShare[];
  /**
   * The obstacles of the frame (`traffic-obstacles.ts`): a new car keeps clear of the player, the
   * player's vehicle, and the animals as it does of the cars (the cars themselves are checked
   * from `cars`).
   */
  readonly obstacles?: { readonly items: readonly Obstacle[]; readonly count: number };
}

/** The distance in which a car at `speed` stops braking comfortably, in meters. */
export function brakingDistance(speed: number): number {
  return (speed * speed) / (2 * COMFORT_BRAKE);
}

/**
 * The bumper to bumper gap two cars of a lane keep at `speed`: the stop gap of the brains plus the
 * braking distance, so the car behind can always stop (`car-brain.ts`).
 */
export function safeGap(speed: number): number {
  return STOP_GAPS.car + brakingDistance(speed);
}

/**
 * True when a car of half length `halfLength` driving at `speed` fits at `s` meters along `edge`:
 * the safe gap to the cars ahead of and behind it in the lane, and `CROSS_SPACING_METERS` from
 * every car elsewhere (the other lane, the junction).
 */
export function spawnClear(
  network: TrafficNetwork,
  cars: readonly CarState[],
  edgeId: number,
  s: number,
  speed: number,
  halfLength = LONGEST_HALF_METERS,
): boolean {
  const edge = network.edges[edgeId];
  if (edge === undefined) return false;
  pointOnEdge(edge, s, POINT);
  const x = POINT.x;
  const z = POINT.z;
  for (const car of cars) {
    if (!car.active) continue;
    if (car.edge === edgeId && car.mode === 'drive') {
      const gap = Math.abs(car.s - s) - car.spec.halfLength - halfLength;
      // The car behind brakes from its own speed; the new car brakes from the spawn speed.
      const behind = car.s < s;
      if (gap < safeGap(behind ? Math.max(car.speed, speed) : speed)) return false;
    } else if (Math.hypot(car.x - x, car.z - z) < CROSS_SPACING_METERS) {
      return false;
    }
  }
  return true;
}

/**
 * True when a car driving at `speed` fits at `s` meters along `edge` beside the obstacles that are
 * not cars: `CROSS_SPACING_METERS` from each, and none on the lane ahead within the safe gap.
 */
export function spawnClearOf(
  network: TrafficNetwork,
  obstacles: { readonly items: readonly Obstacle[]; readonly count: number },
  edgeId: number,
  s: number,
  speed: number,
): boolean {
  const edge = network.edges[edgeId];
  if (edge === undefined) return false;
  pointOnEdge(edge, s, POINT);
  const x = POINT.x;
  const z = POINT.z;
  for (let index = 0; index < obstacles.count; index += 1) {
    const obstacle = obstacles.items[index];
    if (obstacle === undefined || obstacle.owner >= 0) continue;
    if (Math.hypot(obstacle.x - x, obstacle.z - z) < CROSS_SPACING_METERS + obstacle.radius) {
      return false;
    }
    projectOnEdge(edge, obstacle.x, obstacle.z, PROJECTION);
    const ahead = PROJECTION.s - s;
    const reach = safeGap(speed) + LONGEST_HALF_METERS + obstacle.radius + STOP_GAPS[obstacle.kind];
    if (ahead > 0 && ahead < reach && Math.abs(PROJECTION.lateral) < obstacle.radius + 2.5) {
      return false;
    }
  }
  return true;
}

/**
 * A place for a new car near the player (`focus`): on the lane furthest short of its share of
 * cars, at a point drawn by the lane's density, out of the camera's view or behind a hill, away
 * from the junction, the bridge, and the other cars; undefined when the tries find none.
 */
export function findSpawn(
  network: TrafficNetwork,
  focus: { readonly x: number; readonly z: number },
  view: ViewPoint,
  cars: readonly CarState[],
  random: () => number,
  tries = 16,
  options: SpawnOptions = {},
): SpawnSpot | undefined {
  const shares = options.shares ?? laneShares(network, focus.x, focus.z);
  if (shares.length === 0) return undefined;
  // Each lane's need: the cars it wants less the cars it has, never quite zero.
  const needs = shares.map((share) => {
    let have = 0;
    for (const car of cars) {
      if (car.active && car.edge === share.edge && car.s >= share.from && car.s <= share.to) {
        have += 1;
      }
    }
    return Math.max(0.15, share.wanted - have);
  });
  const total = needs.reduce((sum, need) => sum + need, 0);
  const nearest = options.covered === true ? COVERED_MIN_METERS : SPAWN_MIN_METERS;
  for (let attempt = 0; attempt < tries; attempt += 1) {
    let roll = random() * total;
    let index = 0;
    while (index < shares.length - 1 && roll >= (needs[index] ?? 0)) {
      roll -= needs[index] ?? 0;
      index += 1;
    }
    const share = shares[index];
    const edge = share === undefined ? undefined : network.edges[share.edge];
    if (share === undefined || edge === undefined) continue;
    const s = share.from + random() * (share.to - share.from);
    // Busier stretches of the lane get more of its cars.
    if (random() * share.peak > laneDensity(edge, s)) continue;
    // Clear of the junction at the lane's start and end, and of the lane's turning point.
    if (s < STOP_LINE_METERS + 8 || s > edge.length - 30) continue;
    if (edge.zone !== undefined && s > edge.zone.start - 40 && s < edge.zone.end + 10) continue;
    pointOnEdge(edge, s, POINT);
    const x = POINT.x;
    const z = POINT.z;
    const distance = Math.hypot(x - focus.x, z - focus.z);
    if (distance < nearest || distance > TRAFFIC_RADIUS_METERS) continue;
    const unseen =
      options.covered === true ||
      outOfView(view, x, z) ||
      (options.height !== undefined && hiddenByGround(view, x, z, options.height));
    if (!unseen) continue;
    const speed = valueOnEdge(edge, edge.limits, s) * 0.8;
    if (!spawnClear(network, cars, edge.id, s, speed)) continue;
    if (
      options.obstacles !== undefined &&
      !spawnClearOf(network, options.obstacles, edge.id, s, speed)
    ) {
      continue;
    }
    return { edge: edge.id, s, speed };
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
  // Stood still too long, whatever held it: put out again where it is wanted (`traffic-unstick.ts`).
  if (car.stuckFor > RECOVER_SECONDS) return true;
  // More cars than the place wants (the player drove from Town into the fields).
  return surplus && distance > 120;
}
