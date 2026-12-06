import type { CarState, Obstacle, TrafficWorld } from './car-brain.ts';
import { MAX_STEER, moveCar, wrapAngle } from './car-motion.ts';
import { WAIT_SETBACK_METERS } from './junction-turns.ts';
import { crowdedBy } from './k-turn.ts';
import { leadsIntoJam } from './traffic-unstick.ts';
import {
  createEdgePoint,
  createProjection,
  pointOnEdge,
  projectOnEdge,
  type TrafficEdge,
  type TrafficNetwork,
} from './traffic-network.ts';

/**
 * How an ambient car gets back onto the road network when it is off its path or its way across
 * the junction is shut (presentation only, off chain). Three cases:
 *
 * - **Knocked.** A car the player's vehicle knocked loose settles anywhere: across the junction,
 *   half on the plaza, turned sideways. `findTrack` picks the lane or junction link nearest it
 *   that runs its way (links too, so a car inside the junction is never left without a path), and
 *   the car rejoins it.
 * - **Rejoining** (mode `rejoin`): too far off for its steering, the car turns onto the path the
 *   way a driver does in a tight spot: back a few meters on full lock, then forward on the other
 *   lock, again if needed, at walking pace, waiting while anyone is close on the side it moves to.
 *   Lined up, it drives on. This happens in plain view: nothing is taken away.
 * - **Shut in the junction.** A car on a link held by something standing that it may not pass
 *   (the player's vehicle parked in its exit, a wreck, the player) waits a moment, then backs
 *   slowly along its turn until another link of its approach runs where it is (straight on
 *   instead of left) and takes that, or drives on along its own once the way frees up, or backs
 *   out behind its stop line and waits its turn there. And no car is let into a link whose way
 *   out is shut like that: it picks another road or waits at the line.
 *
 * Pure and cheap: path distances over the frame's obstacle list, no physics query. The full scan
 * of the network runs once per knock, and the link checks only for a car at the line or held.
 */

/** A car rejoining its path. */
export interface Rejoin {
  /** 1 forward, -1 in reverse. */
  gear: 1 | -1;
  /** Meters left of the current leg. */
  legLeft: number;
  legs: number;
  /** Seconds the leg has been held by something in its way. */
  heldFor: number;
  /**
   * True while the car backs along its junction link, shut by something standing in its way,
   * until another link of its approach runs where it is, or to its stop line.
   */
  backOut: boolean;
  /** Seconds until a car backing along its link looks again for a way to take. */
  recheck: number;
  /** The link a car backing along its link takes once it stands, -1 for none yet. */
  pending: number;
}

export function createRejoin(): Rejoin {
  return { gear: 1, legLeft: 0, legs: 0, heldFor: 0, backOut: false, recheck: 0, pending: -1 };
}

/** A knocked car finds a path this far from it at most, in meters. */
export const REJOIN_REACH_METERS = 12;
/** The cost of facing away from a path, meters per radian (`findTrack`). */
const HEADING_WEIGHT = 3;
/** The car aims at its path this far ahead: the lateral part of the heading error, in meters. */
const AIM_METERS = 6;
/** Its own steering brings the car back within this heading error, radians. */
export const STEER_BACK_RADIANS = 0.6;
/** Beyond this error the car backs first, radians. */
const REVERSE_FIRST_RADIANS = 1;
/** A reverse leg ends once the error is this small, radians. */
const REVERSE_ENOUGH_RADIANS = 0.3;
/** The car drives on once it faces its path within this error going forward, radians. */
export const REJOIN_DONE_RADIANS = 0.35;
/**
 * And stands within this many meters of it: its lane driving looks for obstacles along the path,
 * so the body must be on it.
 */
export const REJOIN_DONE_METERS = 0.9;
/** One leg is at most this long, in meters; after this many legs the car drives on anyway. */
export const REJOIN_LEG_METERS = 3.5;
export const REJOIN_MAX_LEGS = 8;
/** Speed of a leg, m/s, and how fast the car gets to it and stops, m/s². */
export const REJOIN_SPEED = 1.5;
/** Its speed going forward once the path lies within its steering, m/s. */
export const REJOIN_APPROACH_SPEED = 2.5;
const REJOIN_ACCELERATION = 1.5;
const REJOIN_BRAKE = 3;
/** How fast the wheels turn, radians per second; the car moves once they are this close. */
const STEER_RATE = 1.6;
const STEER_TOLERANCE = 0.2;
/** A leg held this long goes the other way when that is free, in seconds. */
const LEG_HELD_SECONDS = 1.5;
/**
 * A car backing out of the junction stops with its front this far behind the end of its lane, m:
 * where the cars wait, clear of the turns into its road (`junction-turns.ts`).
 */
const BACK_OUT_MARGIN_METERS = WAIT_SETBACK_METERS;
/** And backs at most this far, in meters. */
const BACK_OUT_METERS = 30;
/** A car held on a link this long by something standing takes another way, in seconds. */
export const REROUTE_AFTER_SECONDS = 2.5;
/** How far into the lane after a link its way must be free, in meters. */
const EXIT_CHECK_METERS = 12;
/** Path samples of a way checked for something standing in it, meters apart. */
const CHECK_STEP_METERS = 2;
/** A body is in a way within the car's half width plus its radius plus this, in meters. */
const CHECK_MARGIN_METERS = 0.35;
/** Slower than this, m/s, a body counts as standing. */
const STANDING_SPEED = 0.4;

const POINT = createEdgePoint();
const PROJECTION = createProjection();

/** Where a car lies against a path: the edge, meters along it, and its heading error. */
export interface Track {
  edge: number;
  s: number;
  segment: number;
  lateral: number;
  /** The heading error to the path, radians (positive: the path lies to the left). */
  error: number;
}

export function createTrack(): Track {
  return { edge: -1, s: 0, segment: 0, lateral: 0, error: 0 };
}

/**
 * The heading error of a car to a path: the path's heading less a share for the meters the car
 * stands to its left, so the car aims back onto it. In reverse the share turns the other way.
 */
export function trackError(
  heading: number,
  pathHeading: number,
  lateral: number,
  gear: 1 | -1 = 1,
): number {
  return wrapAngle(pathHeading - gear * Math.atan2(lateral, AIM_METERS) - heading);
}

/**
 * The lane or junction link a car at its place and heading should drive on: the nearest within
 * `REJOIN_REACH_METERS`, weighing how far it faces away. A lane counts only between its ends (past
 * the stop line the junction's links take over). False when nothing is near (the car stays a
 * wreck until it can go unseen).
 */
export function findTrack(car: CarState, network: TrafficNetwork, out: Track): boolean {
  let bestCost = Infinity;
  out.edge = -1;
  for (const edge of network.edges) {
    projectOnEdge(edge, car.x, car.z, PROJECTION);
    if (edge.kind === 'lane' && (PROJECTION.s < -1 || PROJECTION.s > edge.length + 1)) continue;
    const s = Math.min(edge.length, Math.max(0, PROJECTION.s));
    pointOnEdge(edge, s, POINT, PROJECTION.segment);
    const distance = Math.hypot(car.x - POINT.x, car.z - POINT.z);
    if (distance > REJOIN_REACH_METERS) continue;
    const cost = distance + HEADING_WEIGHT * Math.abs(wrapAngle(POINT.heading - car.heading));
    if (cost >= bestCost) continue;
    bestCost = cost;
    out.edge = edge.id;
    out.s = s;
    out.segment = POINT.segment;
    out.lateral = PROJECTION.lateral;
    out.error = trackError(car.heading, POINT.heading, PROJECTION.lateral);
  }
  return out.edge >= 0;
}

/**
 * Starts rejoining when the car is too far off its path for its own steering (heading error
 * `error`), or to back out of the junction. Returns false when the car can simply drive on.
 */
export function beginRejoin(car: CarState, error: number, backOut = false): boolean {
  if (!backOut && Math.abs(error) <= STEER_BACK_RADIANS) return false;
  const rejoin = car.rejoin;
  car.mode = 'rejoin';
  rejoin.gear = backOut || Math.abs(error) > REVERSE_FIRST_RADIANS ? -1 : 1;
  rejoin.legLeft = backOut ? BACK_OUT_METERS : REJOIN_LEG_METERS;
  rejoin.legs = 0;
  rejoin.heldFor = 0;
  rejoin.backOut = backOut;
  rejoin.recheck = 0;
  rejoin.pending = -1;
  car.avoid = 0;
  car.avoidTarget = 0;
  car.backOff = 0;
  car.braking = true;
  return true;
}

/** Hands the car back to its lane driving. */
function finish(car: CarState): void {
  car.mode = 'drive';
  car.rejoin.backOut = false;
  car.speed = Math.max(0, car.speed);
  car.blockedFor = 0;
  car.blocker = undefined;
  car.waitOn = -1;
  car.next = -1;
}

function approach(value: number, target: number, rate: number): number {
  if (value < target) return Math.min(target, value + rate);
  return Math.max(target, value - rate);
}

/** One step of a car rejoining its path (mode `rejoin`). */
export function rejoinStep(
  car: CarState,
  world: TrafficWorld,
  dt: number,
  linkFree: LinkFree,
): void {
  const rejoin = car.rejoin;
  const edge = world.network.edges[car.edge];
  if (edge === undefined) {
    finish(car);
    return;
  }
  if (rejoin.backOut) {
    backAlongStep(car, world, dt, linkFree, edge);
    return;
  }
  projectOnEdge(edge, car.x, car.z, PROJECTION, car.segment);
  car.s = PROJECTION.s;
  car.segment = PROJECTION.segment;
  car.lateral = PROJECTION.lateral;
  pointOnEdge(edge, Math.min(edge.length, Math.max(0, car.s)), POINT, car.segment);
  const error = trackError(car.heading, POINT.heading, car.lateral);
  const stopped = Math.abs(car.speed) < 0.05;

  // Done: lined up with the path going forward (or out of legs).
  if (
    (rejoin.gear === 1 &&
      Math.abs(error) < REJOIN_DONE_RADIANS &&
      Math.abs(car.lateral) < REJOIN_DONE_METERS &&
      car.speed >= 0) ||
    (rejoin.legs >= REJOIN_MAX_LEGS && stopped)
  ) {
    finish(car);
    return;
  }
  // Going forward with the path within its steering: on until it is on the path, however far.
  if (rejoin.gear === 1 && Math.abs(error) < STEER_BACK_RADIANS) {
    rejoin.legLeft = Math.max(rejoin.legLeft, 1);
  }

  // The wheels: toward the path going forward, the other way in reverse.
  const lock = Math.max(-MAX_STEER, Math.min(MAX_STEER, error * 2));
  const wanted = rejoin.gear === 1 ? lock : -lock;

  // The end of a leg: out of meters, or (backing) turned far enough to go forward.
  const legDone =
    rejoin.legLeft <= 0 || (rejoin.gear === -1 && Math.abs(error) < REVERSE_ENOUGH_RADIANS);
  const approaching = rejoin.gear === 1 && Math.abs(error) < STEER_BACK_RADIANS;
  let target = legDone
    ? 0
    : rejoin.gear *
      Math.min(
        approaching ? REJOIN_APPROACH_SPEED : REJOIN_SPEED,
        Math.sqrt(2 * REJOIN_BRAKE * Math.max(0, rejoin.legLeft)),
      );

  // Someone close on the side the car moves to: wait, then try the other way.
  const blocker = crowdedBy(car, world, rejoin.gear);
  car.waitOn = -1;
  if (blocker >= 0) {
    target = 0;
    rejoin.heldFor += dt;
    car.waitOn = world.obstacles[blocker]?.owner ?? -1;
    if (
      rejoin.heldFor >= LEG_HELD_SECONDS &&
      stopped &&
      crowdedBy(car, world, rejoin.gear === 1 ? -1 : 1) < 0
    ) {
      switchGear(car);
      return;
    }
  } else {
    rejoin.heldFor = 0;
  }
  move(car, edge, target, wanted, dt);
  if (legDone && Math.abs(car.speed) < 0.05) switchGear(car);
}

/**
 * Turns the wheels toward `wanted` (the car moves off once they are there), brings the speed
 * toward `target` (none while the car holds), moves the car, and tracks it along `edge`.
 */
function move(car: CarState, edge: TrafficEdge, target: number, wanted: number, dt: number): void {
  let speed = target;
  if (car.hold > 0) {
    car.hold -= dt;
    speed = 0;
  }
  if (Math.abs(car.steer - wanted) > STEER_TOLERANCE && Math.abs(car.speed) < 0.05) speed = 0;
  car.steer = approach(car.steer, wanted, STEER_RATE * dt);
  const rate = Math.abs(speed) > Math.abs(car.speed) ? REJOIN_ACCELERATION : REJOIN_BRAKE;
  car.speed = approach(car.speed, speed, rate * dt);
  car.braking = Math.abs(speed) < Math.abs(car.speed) || speed === 0;
  const x = car.x;
  const z = car.z;
  moveCar(car, dt);
  car.rejoin.legLeft -= Math.hypot(car.x - x, car.z - z);
  projectOnEdge(edge, car.x, car.z, PROJECTION, car.segment);
  car.s = PROJECTION.s;
  car.segment = PROJECTION.segment;
  car.lateral = PROJECTION.lateral;
}

/** Seconds between the looks of a car backing along its link for a way to take. */
const RECHECK_SECONDS = 0.25;
/** Another link runs where the car is when it lies this close, in meters, and runs its way. */
const SWITCH_METERS = 1.5;
const SWITCH_RADIANS = 0.4;

/**
 * One step of a car backing along its junction link (`rerouteHeld`): slowly, following the link
 * back toward its stop line. It stops and drives on along its own link once the way is free
 * again, or along another link of its approach as soon as one runs where it is with its way free
 * and no car crossing it; behind the stop line it waits there, back on its lane, and lets the
 * others go.
 */
function backAlongStep(
  car: CarState,
  world: TrafficWorld,
  dt: number,
  linkFree: LinkFree,
  link: TrafficEdge,
): void {
  const rejoin = car.rejoin;
  projectOnEdge(link, car.x, car.z, PROJECTION, car.segment);
  car.s = PROJECTION.s;
  car.segment = PROJECTION.segment;
  car.lateral = PROJECTION.lateral;
  pointOnEdge(link, Math.min(link.length, Math.max(0, car.s)), POINT, car.segment);
  const stopped = Math.abs(car.speed) < 0.05;
  rejoin.recheck -= dt;
  if (rejoin.pending < 0 && rejoin.recheck <= 0) {
    rejoin.recheck = RECHECK_SECONDS;
    rejoin.pending = wayFree(car, world, link, Math.max(0, car.s))
      ? link.id
      : linkHere(car, world, link, linkFree);
  }
  const behindLine = car.s + car.spec.halfLength < -BACK_OUT_MARGIN_METERS;
  if (stopped && rejoin.pending >= 0) {
    const next = world.network.edges[rejoin.pending];
    if (next !== undefined) {
      projectOnEdge(next, car.x, car.z, PROJECTION);
      car.edge = next.id;
      car.s = Math.max(0, PROJECTION.s);
      car.segment = PROJECTION.segment;
      car.lateral = PROJECTION.lateral;
    }
    // Still in the junction, on a link it holds.
    car.granted = true;
    finish(car);
    return;
  }
  if (stopped && (behindLine || rejoin.legLeft <= 0)) {
    const lane = approachOf(world.network, link.id);
    if (lane !== undefined) {
      projectOnEdge(lane, car.x, car.z, PROJECTION);
      car.edge = lane.id;
      car.s = PROJECTION.s;
      car.segment = PROJECTION.segment;
      car.lateral = PROJECTION.lateral;
    }
    // Behind the line again: the junction is free for the others; it waits its turn.
    car.granted = false;
    car.arrivedAt = -1;
    finish(car);
    car.hold = Math.max(car.hold, 1);
    return;
  }
  const blocker = crowdedBy(car, world, -1);
  car.waitOn = blocker >= 0 ? (world.obstacles[blocker]?.owner ?? -1) : -1;
  const go = rejoin.pending < 0 && !behindLine && rejoin.legLeft > 0 && blocker < 0;
  const error = trackError(car.heading, POINT.heading, car.lateral, -1);
  const lock = Math.max(-MAX_STEER, Math.min(MAX_STEER, error * 2));
  move(car, link, go ? -REJOIN_SPEED : 0, -lock, dt);
}

/**
 * Another link of the approach of `link` that runs where the car stands, its way: within
 * `SWITCH_METERS` and `SWITCH_RADIANS`, its way free, into no jammed lane, and no car crossing
 * it now. -1 for none.
 */
function linkHere(
  car: CarState,
  world: TrafficWorld,
  link: TrafficEdge,
  linkFree: LinkFree,
): number {
  const lane = approachOf(world.network, link.id);
  if (lane === undefined) return -1;
  for (const id of lane.next) {
    const other = world.network.edges[id];
    if (other === undefined || id === link.id) continue;
    projectOnEdge(other, car.x, car.z, PROJECTION);
    const s = Math.min(other.length, Math.max(0, PROJECTION.s));
    pointOnEdge(other, s, POINT, PROJECTION.segment);
    if (Math.hypot(car.x - POINT.x, car.z - POINT.z) > SWITCH_METERS) continue;
    if (Math.abs(wrapAngle(POINT.heading - car.heading)) > SWITCH_RADIANS) continue;
    if (leadsIntoJam(world, id) || !wayFree(car, world, other, s)) continue;
    if (linkFree(car, world, id)) return id;
  }
  return -1;
}

function switchGear(car: CarState): void {
  const rejoin = car.rejoin;
  car.speed = 0;
  rejoin.gear = rejoin.gear === 1 ? -1 : 1;
  rejoin.legs += 1;
  rejoin.legLeft = REJOIN_LEG_METERS;
  rejoin.heldFor = 0;
}

/** True for something a car stops for and may not drive through: it stands, and is no car. */
function standsInTheWay(obstacle: Obstacle): boolean {
  return obstacle.kind !== 'car' && obstacle.speed < STANDING_SPEED;
}

/**
 * True when nothing standing (the player's vehicle, the player, a wreck, an animal) lies on
 * `edge` from `from` meters to its end, and on the lane after it for `EXIT_CHECK_METERS`, within
 * the car's width. Cars are left out: the junction's turns and the room in the exit handle them.
 */
export function wayFree(
  car: CarState,
  world: TrafficWorld,
  edge: TrafficEdge,
  from: number,
): boolean {
  const network = world.network;
  const after = edge.kind === 'link' ? network.edges[edge.next[0] ?? -1] : undefined;
  const total = edge.length - from + (after === undefined ? 0 : EXIT_CHECK_METERS);
  pointOnEdge(edge, (from + edge.length) / 2, POINT);
  const middleX = POINT.x;
  const middleZ = POINT.z;
  const reach = total / 2 + 4;
  for (let index = 0; index < world.obstacleCount; index += 1) {
    const obstacle = world.obstacles[index];
    if (obstacle === undefined || obstacle.owner === car.index || !standsInTheWay(obstacle)) {
      continue;
    }
    if (Math.hypot(obstacle.x - middleX, obstacle.z - middleZ) > reach + EXIT_CHECK_METERS) {
      continue;
    }
    const clear = car.spec.halfWidth + obstacle.radius + CHECK_MARGIN_METERS;
    for (let along = 0; along <= total; along += CHECK_STEP_METERS) {
      const s = from + along;
      if (s <= edge.length || after === undefined) pointOnEdge(edge, s, POINT);
      else pointOnEdge(after, s - edge.length, POINT);
      if (Math.hypot(POINT.x - obstacle.x, POINT.z - obstacle.z) < clear) return false;
    }
  }
  return true;
}

/**
 * The link to take from the stop line of `edge`: the one `roll` (0 to 1) draws, or the next one
 * after it, that neither leads into a jammed lane nor is shut by something standing in it. -1
 * when every one is (the car waits at the line).
 */
export function pickOpenLink(
  car: CarState,
  world: TrafficWorld,
  edge: TrafficEdge,
  roll: number,
): number {
  const count = edge.next.length;
  const first = Math.min(count - 1, Math.floor(roll * count));
  for (let step = 0; step < count; step += 1) {
    const id = edge.next[(first + step) % count] ?? -1;
    const link = world.network.edges[id];
    if (link === undefined || leadsIntoJam(world, id)) continue;
    if (wayFree(car, world, link, 0)) return id;
  }
  return -1;
}

/** The lane whose stop line a link leaves from. */
function approachOf(network: TrafficNetwork, link: number): TrafficEdge | undefined {
  return network.edges.find((edge) => edge.kind === 'lane' && edge.next.includes(link));
}

/** True when a car may drive link `link` now: no car on a crossing path (`junctionFree`). */
export type LinkFree = (car: CarState, world: TrafficWorld, link: number) => boolean;

/**
 * A car held on a junction link by something standing in its way (`obstacle`) for
 * `REROUTE_AFTER_SECONDS` backs along its link (`backAlongStep`): onto another link of its
 * approach where one runs, or back to its stop line. Returns true when it started to.
 */
export function rerouteHeld(car: CarState, world: TrafficWorld, obstacle: Obstacle): boolean {
  const edge = world.network.edges[car.edge];
  if (edge?.kind !== 'link' || !standsInTheWay(obstacle)) return false;
  if (car.blockedFor < REROUTE_AFTER_SECONDS) return false;
  car.blockedFor = 0;
  car.blocker = undefined;
  car.waitOn = -1;
  beginRejoin(car, 0, true);
  return true;
}
