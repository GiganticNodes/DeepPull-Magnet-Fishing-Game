import type { CarState, TrafficWorld } from './car-brain.ts';
import { MAX_STEER, moveCar, wrapAngle } from './car-motion.ts';
import {
  SINGLE_LANE_OFFSET_METERS,
  createProjection,
  projectOnEdge,
  valueOnEdge,
  type TrafficNetwork,
} from './traffic-network.ts';

/**
 * A car turning around at the end of its lane, the way a driver does on a road too narrow for a
 * U-turn (presentation only): forward on full left lock until the front nears the far edge,
 * back on full right lock until the rear nears the near edge, and again until it faces back the
 * way it came, then on into the lane the other way. The wheels turn while the car stands, it
 * stays inside the road and its shoulder, and it waits while anyone is close on the side it
 * moves to; held a while, it takes the next leg early when the other way is free.
 */

/** The legs of a turn in progress. */
export interface KTurn {
  /** 1 forward, -1 in reverse. */
  gear: 1 | -1;
  legs: number;
  /** The middle of the road where the turn started, and the way the lane ran there. */
  originX: number;
  originZ: number;
  heading: number;
  /** How far either side of the middle the car's corners may go, in meters. */
  bound: number;
  /** The lane the car drives on after the turn. */
  target: number;
  /** Seconds the leg has been held by something in its way. */
  heldFor: number;
}

/** Speed of a leg, m/s, and how fast a car speeds up and stops in a turn, m/s². */
export const TURN_SPEED = 1.8;
const TURN_ACCELERATION = 2;
const TURN_BRAKE = 3;
/** The car may reach this far onto the shoulder past the road's edge, in meters. */
export const TURN_SHOULDER_METERS = 0.3;
/** The turn is done once the car faces back within this angle, radians. */
export const TURN_DONE_RADIANS = 0.45;
/** After this many legs the car drives on and lets its steering finish the turn. */
export const TURN_MAX_LEGS = 12;
/** Anyone this close to the car's box, on the side it moves to, holds the leg, in meters. */
const TURN_CLEARANCE_METERS = 1.2;
/** A leg held this long gives way: the car goes the other way when that is free, in seconds. */
export const LEG_HELD_SECONDS = 1.5;
/** The wheels must be this close to full lock before the car moves, radians. */
const LOCK_TOLERANCE = 0.08;
const STEER_RATE = 1.2;

const PROJECTION = createProjection();

/**
 * Starts the turn of a car on its lane: the turn's frame is the middle of the road beside it.
 * Returns false (the car keeps waiting) where the road is a single lane, too narrow to turn.
 */
export function startKTurn(car: CarState, network: TrafficNetwork): boolean {
  const edge = network.edges[car.edge];
  if (edge?.kind !== 'lane' || edge.opposite < 0) return false;
  const offset = valueOnEdge(edge, edge.offsets, car.s, car.segment);
  if (offset < SINGLE_LANE_OFFSET_METERS) return false;
  projectOnEdge(edge, car.x, car.z, PROJECTION, car.segment);
  const heading = car.heading;
  // The lane lies right of the middle: the middle is `offset` to the car's left.
  const turn = car.turn;
  turn.gear = 1;
  turn.legs = 0;
  turn.heading = heading;
  turn.originX = car.x + Math.cos(heading) * (offset - PROJECTION.lateral);
  turn.originZ = car.z - Math.sin(heading) * (offset - PROJECTION.lateral);
  // Two lanes of `offset` each side: the road's half width is twice the lane offset.
  turn.bound = offset * 2 + TURN_SHOULDER_METERS;
  turn.target = edge.opposite;
  turn.heldFor = 0;
  car.mode = 'turn';
  car.speed = 0;
  car.avoid = 0;
  car.avoidTarget = 0;
  car.granted = false;
  car.arrivedAt = -1;
  car.zoneClaim = -1;
  car.braking = true;
  return true;
}

/** The car's corners across the turn's frame: the farthest left and right, in meters. */
export function cornerSpread(car: CarState, turn: KTurn): { left: number; right: number } {
  const { halfWidth, halfLength } = car.spec;
  const fx = Math.sin(car.heading);
  const fz = Math.cos(car.heading);
  // Left of the car and of the turn's frame: (cos h, -sin h).
  const lx = Math.cos(car.heading);
  const lz = -Math.sin(car.heading);
  const ax = Math.cos(turn.heading);
  const az = -Math.sin(turn.heading);
  let left = -Infinity;
  let right = Infinity;
  for (const along of [halfLength, -halfLength]) {
    for (const across of [halfWidth, -halfWidth]) {
      const px = car.x + fx * along + lx * across;
      const pz = car.z + fz * along + lz * across;
      const d = (px - turn.originX) * ax + (pz - turn.originZ) * az;
      left = Math.max(left, d);
      right = Math.min(right, d);
    }
  }
  return { left, right };
}

/**
 * The first obstacle within reach of the car's box on the side it moves to in `gear` (ahead going
 * forward, behind in reverse), as an index into the world's obstacles; -1 when that way is free.
 * Whatever lies on the other side does not hold the leg: a car waiting behind a turn never holds
 * the leg that pulls away from it.
 */
export function crowdedBy(car: CarState, world: TrafficWorld, gear: 1 | -1): number {
  const fx = Math.sin(car.heading);
  const fz = Math.cos(car.heading);
  for (let index = 0; index < world.obstacleCount; index += 1) {
    const obstacle = world.obstacles[index];
    if (obstacle === undefined || obstacle.owner === car.index) continue;
    const dx = obstacle.x - car.x;
    const dz = obstacle.z - car.z;
    const ahead = dx * fx + dz * fz;
    if (ahead * gear < -0.5) continue;
    const side = dx * fz - dz * fx;
    const reach = obstacle.radius + TURN_CLEARANCE_METERS;
    if (
      Math.abs(ahead) < car.spec.halfLength + reach &&
      Math.abs(side) < car.spec.halfWidth + reach
    ) {
      return index;
    }
  }
  return -1;
}

/** Ends the turn: the car drives on along the lane the other way. */
function finish(car: CarState, world: TrafficWorld): void {
  const edge = world.network.edges[car.turn.target];
  if (edge === undefined) return;
  projectOnEdge(edge, car.x, car.z, PROJECTION);
  car.mode = 'drive';
  car.edge = edge.id;
  car.s = Math.max(0, PROJECTION.s);
  car.segment = PROJECTION.segment;
  car.lateral = PROJECTION.lateral;
  car.next = -1;
  car.speed = Math.max(0, car.speed);
  car.blockedFor = 0;
  car.blocker = undefined;
  car.waitOn = -1;
}

/** One step of a turn in legs. */
export function kTurnStep(car: CarState, world: TrafficWorld, dt: number): void {
  const turn = car.turn;
  const facing = wrapAngle(car.heading - turn.heading);
  if (
    turn.gear === 1 &&
    (Math.abs(facing) >= Math.PI - TURN_DONE_RADIANS || turn.legs >= TURN_MAX_LEGS)
  ) {
    finish(car, world);
    return;
  }
  const lock = turn.gear === 1 ? MAX_STEER : -MAX_STEER;
  const spread = cornerSpread(car, turn);
  const margin = (car.speed * car.speed) / (2 * TURN_BRAKE) + 0.15;
  const atEdge =
    turn.gear === 1 ? spread.left > turn.bound - margin : spread.right < -turn.bound + margin;
  let target = turn.gear * TURN_SPEED;
  if (atEdge) target = 0;
  // Something in the way of the leg: wait, and after a while go the other way if that is free.
  const blocker = crowdedBy(car, world, turn.gear);
  car.waitOn = -1;
  if (blocker >= 0) {
    target = 0;
    turn.heldFor += dt;
    car.waitOn = world.obstacles[blocker]?.owner ?? -1;
    if (
      turn.heldFor >= LEG_HELD_SECONDS &&
      Math.abs(car.speed) < 0.05 &&
      crowdedBy(car, world, turn.gear === 1 ? -1 : 1) < 0
    ) {
      car.speed = 0;
      turn.gear = turn.gear === 1 ? -1 : 1;
      turn.legs += 1;
      turn.heldFor = 0;
      return;
    }
  } else {
    turn.heldFor = 0;
  }
  // The wheels turn to full lock while the car stands.
  if (Math.abs(car.steer - lock) > LOCK_TOLERANCE) target = 0;
  if (Math.abs(car.speed) < 0.05 || target !== 0 || atEdge) {
    car.steer =
      car.steer < lock
        ? Math.min(lock, car.steer + STEER_RATE * dt)
        : Math.max(lock, car.steer - STEER_RATE * dt);
  }
  const rate = Math.abs(target) > Math.abs(car.speed) ? TURN_ACCELERATION : TURN_BRAKE;
  car.speed =
    car.speed < target
      ? Math.min(target, car.speed + rate * dt)
      : Math.max(target, car.speed - rate * dt);
  car.braking = target === 0;
  moveCar(car, dt);
  // A leg ends once the car stands at the edge: the next goes the other way.
  if (atEdge && Math.abs(car.speed) < 0.05) {
    car.speed = 0;
    turn.gear = turn.gear === 1 ? -1 : 1;
    turn.legs += 1;
    turn.heldFor = 0;
  }
}
