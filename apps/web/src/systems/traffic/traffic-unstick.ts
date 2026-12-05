import type { CarState, Obstacle, TrafficWorld } from './car-brain.ts';
import { moveCar } from './car-motion.ts';
import {
  createProjection,
  projectOnEdge,
  valueOnEdge,
  type TrafficEdge,
} from './traffic-network.ts';

/**
 * What keeps the ambient traffic from jamming for good (presentation only, off chain). Every
 * wait of a car is meant to end: the car ahead drives on, the junction or the old bridge frees
 * up, the player moves. Where two cars wait for each other instead (a car pulled out to pass
 * meets one coming the other way, two cars nose to nose where the lanes merge), the one with the
 * lower priority backs off along its lane until the other can go. A car that turns around keeps
 * the cars behind it at a distance, and a car stuck anyway is taken away once nobody sees it
 * (`shouldDespawn` in `traffic-spawn.ts`, the spawner puts a new one where it is wanted).
 *
 * Pure and cheap: the cycle walk runs only for a car that has stood for a few seconds behind
 * another car, over at most the cars of the pool, with no physics query.
 */

/** A car slower than this, m/s, counts as standing for the stuck timer. */
export const STUCK_SPEED = 0.3;
/** Cars that wait for each other this long, in seconds, count as deadlocked. */
export const DEADLOCK_SECONDS = 3;
/** A car standing this long out of view is taken away and put out again elsewhere, in seconds. */
export const RECOVER_SECONDS = 12;
/**
 * A car backing off for a deadlock goes back at least this far (the other car creeps after it),
 * then on while the other still waits for it, at most `BACK_OFF_METERS`.
 */
export const BACK_OFF_MIN_METERS = 8;
export const BACK_OFF_METERS = 14;
/** Its speed backing off, m/s, and how fast it gets to it and stops, m/s². */
export const BACK_SPEED = 1.5;
const BACK_ACCELERATION = 1.5;
/** It needs this much free room behind its bumper to back off, in meters. */
export const BACK_ROOM_METERS = 1.5;
/** After backing off it waits this long before it drives on, in seconds. */
export const BACK_HOLD_SECONDS = 2;
/**
 * A car keeps this far, in meters, from a car turning around in front of it, or pulling out to
 * pass something.
 */
export const TURN_KEEP_METERS = 6;
/**
 * A car standing close behind something it passes starts its way around this many meters behind
 * itself, so it is already part out where it stands (`tryPass` of `car-brain.ts`): the stop gap
 * is measured in path samples 2 m apart, so a car can stand up to 2 m nearer than the gap.
 */
export const CLOSE_START_METERS = 3;
/** The gap a car needs to pull out around something standing in its lane, in meters. */
export const PASS_ROOM_METERS = 6.5;
/**
 * A waiting car stops this far before the point where the lanes start to merge for the single
 * lane stretch, in meters: a car coming out of the stretch passes it with full lane spacing.
 */
const ZONE_HOLD_MARGIN_METERS = 1;
/** The merge is searched this far before the single lane stretch, in meters. */
const ZONE_SEARCH_METERS = 60;
/**
 * The room a car needs to turn around in the road, past its box, in meters: in the other lane
 * ahead (where the first leg swings to), in its own lane ahead, and behind (the legs in reverse).
 */
const TURN_ROOM_AHEAD_METERS = 5;
const TURN_ROOM_OWN_LANE_METERS = 3;
const TURN_ROOM_BEHIND_METERS = 2;
const TURN_ROOM_SIDE_METERS = 0.5;

/** A lane counts as jammed while a car on it has stood this long, in seconds. */
export const JAM_SECONDS = 15;

const PROJECTION = createProjection();

/** True while a car on lane `laneId` has stood for `JAM_SECONDS`. */
export function laneJammed(world: TrafficWorld, laneId: number): boolean {
  if (laneId < 0) return false;
  for (const other of world.cars) {
    if (other.active && other.edge === laneId && other.stuckFor > JAM_SECONDS) return true;
  }
  return false;
}

/** True when the edge `id` (a link across the junction, or a lane) leads into a jammed lane. */
export function leadsIntoJam(world: TrafficWorld, id: number): boolean {
  const edge = world.network.edges[id];
  if (edge === undefined) return false;
  return laneJammed(world, edge.kind === 'link' ? (edge.next[0] ?? -1) : id);
}

/**
 * The edge to take after `edge`: the one `roll` (0 to 1) draws, or the next one after it that does
 * not lead into a jammed lane, so cars stop queuing into a road the player blocks. -1 without one.
 */
export function pickNext(world: TrafficWorld, edge: TrafficEdge, roll: number): number {
  const count = edge.next.length;
  if (count === 0) return -1;
  const first = Math.min(count - 1, Math.floor(roll * count));
  for (let step = 0; step < count; step += 1) {
    const id = edge.next[(first + step) % count] ?? -1;
    if (!leadsIntoJam(world, id)) return id;
  }
  return edge.next[first] ?? -1;
}

/** Updates how long the car has stood still (any mode). Call once per step. */
export function trackStuck(car: CarState, dt: number): void {
  car.stuckFor = Math.abs(car.speed) < STUCK_SPEED ? car.stuckFor + dt : 0;
}

const HOLDS = new WeakMap<TrafficEdge, number>();

/**
 * Meters before the start of its lane's single lane stretch where a car waiting for the stretch
 * stops its front: before the lanes begin to merge toward the middle. 0 without a stretch.
 */
export function zoneHoldMeters(edge: TrafficEdge): number {
  const zone = edge.zone;
  if (zone === undefined) return 0;
  const known = HOLDS.get(edge);
  if (known !== undefined) return known;
  // The full lane offset before the merge, then the last point back from the stretch that has it.
  const from = Math.max(0, zone.start - ZONE_SEARCH_METERS);
  let full = 0;
  for (let s = from; s <= zone.start; s += 1) {
    full = Math.max(full, valueOnEdge(edge, edge.offsets, s));
  }
  let merge = from;
  for (let s = zone.start; s >= from; s -= 0.5) {
    if (valueOnEdge(edge, edge.offsets, s) >= full - 0.02) {
      merge = s;
      break;
    }
  }
  const hold = zone.start - merge + ZONE_HOLD_MARGIN_METERS;
  HOLDS.set(edge, hold);
  return hold;
}

/** Where an obstacle lies from a car: meters ahead of its middle and to its left. */
function local(car: CarState, obstacle: Obstacle): { ahead: number; left: number } {
  const fx = Math.sin(car.heading);
  const fz = Math.cos(car.heading);
  const dx = obstacle.x - car.x;
  const dz = obstacle.z - car.z;
  // The left of a heading is (cos h, -sin h).
  return { ahead: dx * fx + dz * fz, left: dx * fz - dz * fx };
}

/** True when nothing lies within `BACK_ROOM_METERS` behind the car's rear bumper. */
export function roomBehind(car: CarState, world: TrafficWorld): boolean {
  const { halfLength, halfWidth } = car.spec;
  for (let index = 0; index < world.obstacleCount; index += 1) {
    const obstacle = world.obstacles[index];
    if (obstacle === undefined || obstacle.owner === car.index) continue;
    const { ahead, left } = local(car, obstacle);
    if (ahead > 0 || ahead < -(halfLength + obstacle.radius + BACK_ROOM_METERS)) continue;
    if (Math.abs(left) < halfWidth + obstacle.radius + 0.2) return false;
  }
  return true;
}

/**
 * True when the road around a car is free enough to turn around in it: nothing across both lanes
 * and the shoulder from just behind the car to some meters ahead in the other lane, and a few
 * meters ahead in its own (the turn swings out to the left first; a car standing ahead in the
 * lane does not hold it). `offset` is the lane's distance from the middle of the road.
 */
export function turnRoom(car: CarState, world: TrafficWorld, offset: number): boolean {
  const { halfLength } = car.spec;
  // The road from the right edge of the lane to the far edge, with the turn's shoulder.
  const right = -(offset + 0.3);
  const leftEdge = 3 * offset + 0.3;
  for (let index = 0; index < world.obstacleCount; index += 1) {
    const obstacle = world.obstacles[index];
    if (obstacle === undefined || obstacle.owner === car.index) continue;
    const { ahead, left } = local(car, obstacle);
    const reach = obstacle.radius + TURN_ROOM_SIDE_METERS;
    if (left < right - reach || left > leftEdge + reach) continue;
    if (ahead < -(halfLength + TURN_ROOM_BEHIND_METERS + obstacle.radius)) continue;
    // Past the middle of the road (`offset` to the left): the other lane.
    const room = left > offset ? TURN_ROOM_AHEAD_METERS : TURN_ROOM_OWN_LANE_METERS;
    if (ahead > halfLength + room + obstacle.radius) continue;
    return false;
  }
  return true;
}

/** True while the car backs off, or still rolls backward from it. */
export function backingOff(car: CarState): boolean {
  return car.backOff > 0 || car.speed < -0.01;
}

/** The cars of a wait cycle through `car`, scratch. */
const CYCLE: CarState[] = [];

/**
 * True when `car` stands in a cycle of cars waiting for each other (every one standing for
 * `DEADLOCK_SECONDS`) and is the one to give way: the cycle's lowest priority car that has room
 * to back off. A car passing something or turning around keeps priority over one in its lane;
 * between equals the higher index gives way. Every car of a cycle comes to the same answer.
 */
export function shouldBackOff(car: CarState, world: TrafficWorld): boolean {
  if (car.waitOn < 0 || car.stuckFor < DEADLOCK_SECONDS) return false;
  CYCLE.length = 0;
  let current: CarState = car;
  let closed = false;
  for (let guard = 0; guard < world.cars.length && !closed; guard += 1) {
    CYCLE.push(current);
    const next = world.cars[current.waitOn];
    if (next === undefined || !next.active || next.stuckFor < DEADLOCK_SECONDS) break;
    if (next === car) closed = true;
    // A chain into a cycle without this car: the cars of that cycle sort it out.
    else if (CYCLE.includes(next)) break;
    else current = next;
  }
  if (!closed) {
    CYCLE.length = 0;
    return false;
  }
  let chosen: CarState | undefined;
  for (const member of CYCLE) {
    if (member.mode !== 'drive' || member.backOff > 0 || !roomBehind(member, world)) continue;
    if (chosen === undefined) {
      chosen = member;
      continue;
    }
    const memberBusy = member.avoidTarget !== 0;
    const chosenBusy = chosen.avoidTarget !== 0;
    if (memberBusy !== chosenBusy ? chosenBusy : member.index > chosen.index) chosen = member;
  }
  CYCLE.length = 0;
  return chosen === car;
}

/** Seconds a car stands too close to something it could pass before it backs off. */
export const SHORT_GAP_SECONDS = 1.5;
/**
 * A car backs off for room only when it lacks at least this much of `PASS_ROOM_METERS`, in meters:
 * a car that braked to its normal gap (a little inside `PASS_ROOM_METERS` for some kinds) passes
 * from where it stands.
 */
const SHORT_GAP_MIN_METERS = 2;

/**
 * How far a car held by something standing that it may pass (`STOP_GAPS` of `car-brain.ts`, all
 * kinds but cars) must back off to have room to pull out around it, in meters: 0 when it has the
 * room, has not stood `SHORT_GAP_SECONDS` yet, or cannot back off.
 */
export function roomToPass(
  car: CarState,
  world: TrafficWorld,
  obstacle: Obstacle,
  distance: number,
): number {
  if (obstacle.kind === 'car' || car.avoidTarget !== 0) return 0;
  if (car.stuckFor < SHORT_GAP_SECONDS || obstacle.speed >= STUCK_SPEED) return 0;
  const short = PASS_ROOM_METERS - distance;
  if (short < SHORT_GAP_MIN_METERS || !roomBehind(car, world)) return 0;
  return Math.min(short, BACK_OFF_METERS);
}

/** True while some car still waits for `car`. */
function stillWaitedFor(car: CarState, world: TrafficWorld): boolean {
  for (const other of world.cars) {
    if (other !== car && other.active && other.waitOn === car.index) return true;
  }
  return false;
}

/** How far ahead a car backing off watches for a car coming the other way out of its lane, m. */
const PASSER_WATCH_METERS = 16;

/**
 * True while a car coming the other way, still out of its lane passing something, is within
 * `PASSER_WATCH_METERS` ahead of `car` and near its lane: it pulls back in toward `car`, which
 * keeps backing off until the passer is home.
 */
function passerComing(car: CarState, world: TrafficWorld): boolean {
  const fx = Math.sin(car.heading);
  const fz = Math.cos(car.heading);
  for (const other of world.cars) {
    if (other === car || !other.active || other.mode !== 'drive' || other.avoidTarget === 0) {
      continue;
    }
    // Coming the other way.
    if (Math.sin(other.heading) * fx + Math.cos(other.heading) * fz > -0.5) continue;
    const dx = other.x - car.x;
    const dz = other.z - car.z;
    const ahead = dx * fx + dz * fz;
    const left = dx * fz - dz * fx;
    const reach = car.spec.halfLength + other.spec.halfLength + PASSER_WATCH_METERS;
    if (ahead > 0 && ahead < reach && Math.abs(left) < 4) return true;
  }
  return false;
}

/**
 * One step of a car backing off along its lane, straight back at walking pace, while it has room
 * behind and meters left: for a deadlock `BACK_OFF_MIN_METERS`, then on while a car still waits
 * for it; for room to pass, the meters it lacks. Then it stops and waits `BACK_HOLD_SECONDS`
 * before it drives on.
 */
export function backOffStep(car: CarState, world: TrafficWorld, dt: number): void {
  const edge = world.network.edges[car.edge];
  // Backing off for a car that waits for it, or for room to pass something standing.
  const going =
    edge !== undefined &&
    car.backOff > 0 &&
    car.s - car.spec.halfLength > 1 &&
    roomBehind(car, world) &&
    (car.blocker !== 'car' ||
      BACK_OFF_METERS - car.backOff < BACK_OFF_MIN_METERS ||
      stillWaitedFor(car, world) ||
      passerComing(car, world));
  const target = going ? -BACK_SPEED : 0;
  car.speed =
    car.speed < target
      ? Math.min(target, car.speed + BACK_ACCELERATION * dt)
      : Math.max(target, car.speed - BACK_ACCELERATION * dt);
  // Straight back: the wheels come to the middle.
  car.steer = Math.abs(car.steer) < 1.6 * dt ? 0 : car.steer - Math.sign(car.steer) * 1.6 * dt;
  car.braking = true;
  car.waitOn = -1;
  const before = car.s;
  moveCar(car, dt);
  if (edge !== undefined) {
    projectOnEdge(edge, car.x, car.z, PROJECTION, car.segment);
    car.s = PROJECTION.s;
    car.segment = PROJECTION.segment;
    car.lateral = PROJECTION.lateral;
  }
  car.backOff -= Math.abs(car.s - before);
  if (!going && Math.abs(car.speed) < 0.05) {
    car.speed = 0;
    car.backOff = 0;
    car.hold = Math.max(car.hold, BACK_HOLD_SECONDS);
  }
}
