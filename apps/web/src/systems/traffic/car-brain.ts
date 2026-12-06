import { carWheelbase, rearAxle, type TrafficCarSpec } from './car-models.ts';
import { MAX_STEER, moveCar, wrapAngle } from './car-motion.ts';
import { WAIT_SETBACK_METERS, turnSteer } from './junction-turns.ts';
import { kTurnStep, startKTurn, type KTurn } from './k-turn.ts';
import {
  beginRejoin,
  createRejoin,
  createTrack,
  findTrack,
  pickOpenLink,
  rejoinStep,
  rerouteHeld,
  wayFree,
  type Rejoin,
} from './rejoin.ts';
import {
  BACK_OFF_METERS,
  CLOSE_START_METERS,
  TURN_KEEP_METERS,
  backOffStep,
  backingOff,
  leadsIntoJam,
  pickNext,
  roomToPass,
  shouldBackOff,
  trackStuck,
  turnRoom,
  zoneHoldMeters,
} from './traffic-unstick.ts';
import {
  SINGLE_LANE_OFFSET_METERS,
  createEdgePoint,
  createProjection,
  pointOnEdge,
  projectOnEdge,
  valueOnEdge,
  type TrafficEdge,
  type TrafficNetwork,
} from './traffic-network.ts';

/**
 * How one ambient car drives (presentation only, off chain): it follows its lane with a simple
 * steering model (pure pursuit of a point ahead on the lane, a bicycle model for the motion),
 * at the speed the lane allows, slower before bends, and brakes for whatever lies on its path:
 * another car, the player on foot or in the vehicle, a resident, an animal, a wreck. At the
 * town junction it stops at the line and goes when no car on a crossing path is in the junction
 * or got there first; on the old bridge one direction drives at a time. Blocked by the player it
 * honks; blocked by something that stands still it steers around it through the other lane when
 * that is free, and otherwise waits. At the end of its lane it turns around in a few legs.
 *
 * Pure: the scene (`entities/traffic/AmbientTraffic.tsx`) hands it the obstacles of the frame
 * and draws the car where it says. Nothing here reads game state (CLAUDE.md section 9).
 */

/** What a car brakes for. */
export type ObstacleKind = 'car' | 'wreck' | 'player' | 'vehicle' | 'pedestrian' | 'animal';

/** A circle on the ground that a car must not drive into. */
export interface Obstacle {
  x: number;
  z: number;
  radius: number;
  /** Ground speed in m/s. */
  speed: number;
  kind: ObstacleKind;
  /** Index of the car the circle belongs to, -1 for anything else. */
  owner: number;
  /** Circles of one body share a group (a car's two, the player's vehicle's three). */
  group: number;
}

export function createObstacle(): Obstacle {
  return { x: 0, z: 0, radius: 0, speed: 0, kind: 'car', owner: -1, group: -1 };
}

/** `rejoin`: getting back onto its path after a knock or out of a shut junction (`rejoin.ts`). */
export type CarMode = 'drive' | 'turn' | 'rejoin' | 'crash';

/** Path samples ahead of a car: this many, this far apart. */
export const PATH_SAMPLES = 24;
export const PATH_STEP_METERS = 2;

export interface CarState {
  readonly index: number;
  spec: TrafficCarSpec;
  active: boolean;
  mode: CarMode;
  /** The edge driven and meters along it (of the car's middle). */
  edge: number;
  s: number;
  segment: number;
  /** The edge chosen after this one, -1 until the car picks. */
  next: number;
  x: number;
  z: number;
  /** Yaw in radians; heading 0 faces +Z. */
  heading: number;
  /** Speed along the heading, m/s; negative while reversing. */
  speed: number;
  /** Angle of the front wheels, radians, positive to the left. */
  steer: number;
  /** How far the wheels have rolled, radians. */
  spin: number;
  /**
   * A pass around a standing obstacle, along the edge: the car moves over by `avoidTarget`
   * meters to the left from `avoidStart` on, and back from `avoidEnd` on, each over
   * `PASS_RAMP_METERS`. `avoidTarget` is 0 without a pass; `avoid` is the shift where the car is.
   */
  avoid: number;
  avoidTarget: number;
  avoidStart: number;
  avoidEnd: number;
  /** The group of the body being passed. */
  passGroup: number;
  /** Where the car is across its lane now, meters to the left. */
  lateral: number;
  /** When the car came to a stop at the junction line, -1 while it has not. */
  arrivedAt: number;
  /** True once the car may drive into the junction. */
  granted: boolean;
  /** The single lane stretch the car drives through or will next, -1 for none. */
  zoneClaim: number;
  /** Seconds the car has been held by an obstacle, and by what. */
  blockedFor: number;
  blocker: ObstacleKind | undefined;
  /** When the car honked last (seconds of the world clock). */
  honkAt: number;
  /** True while the car slows down hard enough to light its brake lamps. */
  braking: boolean;
  /** Seconds the car waits before it drives on (after a crash or backing off). */
  hold: number;
  /** Index of the car this one stands behind this frame, -1 for none (`traffic-unstick.ts`). */
  waitOn: number;
  /** Seconds the car has stood still, in any mode. */
  stuckFor: number;
  /** Meters the car may still back off to break a deadlock, 0 while it does not. */
  backOff: number;
  /** The turn in legs at the end of a lane. */
  readonly turn: KTurn;
  /** The legs back onto its path (`rejoin.ts`). */
  readonly rejoin: Rejoin;
  /** Path samples of this frame: points ahead along the lane, with the shift. */
  readonly pathX: Float64Array;
  readonly pathZ: Float64Array;
}

export function createCar(index: number, spec: TrafficCarSpec): CarState {
  return {
    index,
    spec,
    active: false,
    mode: 'drive',
    edge: 0,
    s: 0,
    segment: 0,
    next: -1,
    x: 0,
    z: 0,
    heading: 0,
    speed: 0,
    steer: 0,
    spin: 0,
    avoid: 0,
    avoidTarget: 0,
    avoidStart: 0,
    avoidEnd: 0,
    passGroup: Number.NaN,
    lateral: 0,
    arrivedAt: -1,
    granted: false,
    zoneClaim: -1,
    blockedFor: 0,
    blocker: undefined,
    honkAt: -Infinity,
    braking: false,
    hold: 0,
    waitOn: -1,
    stuckFor: 0,
    backOff: 0,
    turn: {
      gear: 1,
      legs: 0,
      heldFor: 0,
      originX: 0,
      originZ: 0,
      heading: 0,
      bound: 0,
      target: -1,
    },
    rejoin: createRejoin(),
    pathX: new Float64Array(PATH_SAMPLES),
    pathZ: new Float64Array(PATH_SAMPLES),
  };
}

/** What a car sees of the world this frame. */
export interface TrafficWorld {
  readonly network: TrafficNetwork;
  /** Seconds of the world clock. */
  readonly time: number;
  readonly cars: readonly CarState[];
  readonly obstacles: readonly Obstacle[];
  readonly obstacleCount: number;
  readonly random: () => number;
}

/** What a step asks of the scene. */
export interface CarEvents {
  /** The car honks this frame. */
  honk: boolean;
}

/** Comfortable braking and acceleration, m/s². */
export const COMFORT_BRAKE = 3;
export const ACCELERATION = 1.8;
/** The hardest a car brakes for something suddenly in its way, m/s². */
export const EMERGENCY_BRAKE = 9;
/** How fast the front wheels turn, radians per second. */
const STEER_RATE = 1.6;
/** How far a car looks for obstacles beside its path: its half width plus this, in meters. */
export const PATH_MARGIN_METERS = 0.35;
/** The gap a car keeps to what it stops for, in meters, by kind. */
export const STOP_GAPS: Readonly<Record<ObstacleKind, number>> = {
  car: 2,
  // Things a car may pass: room to pull out around them (`PASS_RAMP_METERS`).
  wreck: 7.5,
  player: 7,
  vehicle: 7.5,
  pedestrian: 7,
  animal: 7,
};
/** Seconds a car waits at the junction line before it may go. */
export const STOP_HOLD_SECONDS = 0.6;
/** A car counts as standing at the line within this many meters of it. */
const AT_LINE_METERS = 1.6;
/** The junction must be clear this far into the lane a car turns into, in meters. */
const EXIT_ROOM_METERS = 9;
/** A car claims a single lane stretch this far before it, in meters. */
export const ZONE_CLAIM_METERS = 30;
/** A car honks after this many seconds held up by the player, at most this often. */
export const HONK_AFTER_SECONDS = 1.2;
export const HONK_EVERY_SECONDS = 6;
/** Seconds a car waits behind something standing before it tries to pass it, by kind. */
export const PASS_AFTER_SECONDS: Readonly<Partial<Record<ObstacleKind, number>>> = {
  wreck: 1.5,
  player: 3.5,
  vehicle: 2,
  pedestrian: 4,
  animal: 5,
};
/** An obstacle slower than this, m/s, counts as standing. */
const STANDING_SPEED = 0.4;
/** A passing car moves over, and back, over this many meters of its lane. */
export const PASS_RAMP_METERS = 9;
/**
 * The planned way around keeps at least this far from the body passed, in meters: room for the
 * steering to lag behind the plan.
 */
const PASS_LAG_METERS = 0.35;
/** A passing car aims this far from the thing it passes, in meters. */
const PASS_CLEARANCE = 1;
/** No pass starts this close to the junction or a single lane stretch, in meters. */
const NO_PASS_METERS = 25;
/** The oncoming lane must be free this far past the obstacle, in meters. */
const ONCOMING_CLEAR_METERS = 45;
/** The top speed while passing, m/s. */
const PASS_SPEED = 3;
/** A car held this long by something that does not move turns around, in seconds. */
export const GIVE_UP_SECONDS = 40;

/** A knocked car waits this long before it drives on, in seconds. */
export const RESUME_HOLD_SECONDS = 2.5;

// Scratch values: cars step one at a time.
const POINT = createEdgePoint();
const PROJECTION = createProjection();
const TRACK = createTrack();

function approach(value: number, target: number, rate: number): number {
  if (value < target) return Math.min(target, value + rate);
  return Math.max(target, value - rate);
}

function edgeOf(network: TrafficNetwork, id: number): TrafficEdge {
  const edge = network.edges[id];
  if (edge === undefined) throw new RangeError(`No traffic edge ${id}.`);
  return edge;
}

/** Puts a car on an edge at `s` meters, facing along it, moving at `speed`. */
export function placeCar(
  car: CarState,
  network: TrafficNetwork,
  edgeId: number,
  s: number,
  speed: number,
): void {
  const edge = edgeOf(network, edgeId);
  pointOnEdge(edge, s, POINT);
  car.active = true;
  car.mode = 'drive';
  car.edge = edgeId;
  car.s = s;
  car.segment = POINT.segment;
  car.next = -1;
  car.x = POINT.x;
  car.z = POINT.z;
  car.heading = POINT.heading;
  car.speed = speed;
  car.steer = 0;
  car.avoid = 0;
  car.avoidTarget = 0;
  car.avoidEnd = 0;
  car.lateral = 0;
  car.arrivedAt = -1;
  car.granted = false;
  car.zoneClaim = -1;
  car.blockedFor = 0;
  car.blocker = undefined;
  car.braking = false;
  car.hold = 0;
  car.waitOn = -1;
  car.stuckFor = 0;
  car.backOff = 0;
}

/**
 * Picks the edge after the current one when the car gets near its end, past a road that is jammed
 * (`pickNext`).
 */
function chooseNext(car: CarState, edge: TrafficEdge, world: TrafficWorld): void {
  if (car.next >= 0 || edge.next.length === 0) return;
  car.next = pickNext(world, edge, world.random());
}

function smoothstep(edge0: number, edge1: number, value: number): number {
  const t = Math.min(1, Math.max(0, (value - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

/** The sideways shift of a car's pass at `s` meters along its edge, to the left. */
export function passShift(car: CarState, s: number): number {
  if (car.avoidTarget === 0) return 0;
  const out = smoothstep(car.avoidStart, car.avoidStart + PASS_RAMP_METERS, s);
  const back = 1 - smoothstep(car.avoidEnd, car.avoidEnd + PASS_RAMP_METERS, s);
  return car.avoidTarget * out * back;
}

/**
 * Fills the car's path samples: points every `PATH_STEP_METERS` from its middle forward along
 * its edge and the next, shifted sideways on lanes by its pass. Returns how many samples lie on
 * the current edge.
 */
function samplePath(car: CarState, network: TrafficNetwork): number {
  const edge = edgeOf(network, car.edge);
  const next = car.next >= 0 ? network.edges[car.next] : undefined;
  let onEdge = 0;
  let hint = car.segment;
  let nextHint = 0;
  for (let k = 0; k < PATH_SAMPLES; k += 1) {
    const s = car.s + k * PATH_STEP_METERS;
    if (s <= edge.length || next === undefined) {
      pointOnEdge(edge, Math.min(s, edge.length), POINT, hint);
      hint = POINT.segment;
      onEdge += 1;
      const lateral = edge.kind === 'lane' ? passShift(car, s) : 0;
      // The left of a heading is +X when it faces +Z: (cos h, -sin h).
      car.pathX[k] = POINT.x + Math.cos(POINT.heading) * lateral;
      car.pathZ[k] = POINT.z - Math.sin(POINT.heading) * lateral;
      if (s > edge.length) {
        // Past the end of a lane without a next edge: straight on, for the obstacle check.
        const beyond = s - edge.length;
        car.pathX[k] = (car.pathX[k] ?? 0) + Math.sin(POINT.heading) * beyond;
        car.pathZ[k] = (car.pathZ[k] ?? 0) + Math.cos(POINT.heading) * beyond;
      }
    } else {
      pointOnEdge(next, s - edge.length, POINT, nextHint);
      nextHint = POINT.segment;
      car.pathX[k] = POINT.x;
      car.pathZ[k] = POINT.z;
    }
  }
  return onEdge;
}

/** The nearest obstacle on the path samples: meters from the front bumper to it, and which. */
interface PathHit {
  distance: number;
  index: number;
}

const HIT: PathHit = { distance: Infinity, index: -1 };

/** No group: `firstHit` looks past nothing. */
const NO_GROUP = Number.NaN;

/**
 * The first obstacle the car's path runs into: meters from its front bumper (negative when it
 * already touches), and its index; `skip` is a group to look past (the body being passed).
 */
function firstHit(car: CarState, world: TrafficWorld, skip: number, out: PathHit): PathHit {
  out.distance = Infinity;
  out.index = -1;
  const { spec } = car;
  const fx = Math.sin(car.heading);
  const fz = Math.cos(car.heading);
  const reach = PATH_SAMPLES * PATH_STEP_METERS + spec.halfLength;
  for (let index = 0; index < world.obstacleCount; index += 1) {
    const obstacle = world.obstacles[index];
    if (obstacle === undefined || obstacle.owner === car.index || obstacle.group === skip) {
      continue;
    }
    const dx = obstacle.x - car.x;
    const dz = obstacle.z - car.z;
    if (Math.abs(dx) > reach + obstacle.radius || Math.abs(dz) > reach + obstacle.radius) {
      continue;
    }
    // Behind the car's middle: not on its way (a car behind it waits for it, not the other way).
    if (dx * fx + dz * fz < -0.5) continue;
    const clear = spec.halfWidth + obstacle.radius + PATH_MARGIN_METERS;
    for (let k = 0; k < PATH_SAMPLES; k += 1) {
      const gap = Math.hypot((car.pathX[k] ?? 0) - obstacle.x, (car.pathZ[k] ?? 0) - obstacle.z);
      if (gap >= clear) continue;
      const distance = k * PATH_STEP_METERS - spec.halfLength - obstacle.radius;
      if (distance < out.distance) {
        out.distance = distance;
        out.index = index;
      }
      break;
    }
  }
  return out;
}

/** The speed from which a car stops within `meters` braking at `brake`. */
function stopSpeed(meters: number, brake: number): number {
  return Math.sqrt(2 * brake * Math.max(0, meters));
}

/** True when no other car holds or waits first for a link that crosses `link`. */
export function junctionFree(car: CarState, world: TrafficWorld, link: number): boolean {
  const conflicts = world.network.conflicts.get(link);
  for (const other of world.cars) {
    if (other === car || !other.active || other.mode === 'crash') continue;
    const otherEdge = world.network.edges[other.edge];
    // On a crossing link now, or allowed onto one.
    if (otherEdge?.kind === 'link' && conflicts?.has(other.edge) === true) return false;
    if (other.granted && other.next >= 0 && conflicts?.has(other.next) === true) return false;
    // Waiting at another line since before this car, for a crossing link.
    if (
      other.arrivedAt >= 0 &&
      !other.granted &&
      other.next >= 0 &&
      conflicts?.has(other.next) === true &&
      (other.arrivedAt < car.arrivedAt ||
        (other.arrivedAt === car.arrivedAt && other.index < car.index))
    ) {
      return false;
    }
  }
  // Room in the lane beyond: a car never stops inside the junction behind a queue.
  const exit = world.network.edges[link]?.next[0] ?? -1;
  for (const other of world.cars) {
    if (other === car || !other.active) continue;
    if (other.edge === exit && other.s - other.spec.halfLength < EXIT_ROOM_METERS) return false;
  }
  return true;
}

/** True when no car of the other direction holds the single lane stretch `zone`. */
export function zoneFree(car: CarState, world: TrafficWorld, zone: number): boolean {
  const mine = world.network.edges[car.edge]?.outbound;
  for (const other of world.cars) {
    if (other === car || !other.active || other.zoneClaim !== zone) continue;
    if (world.network.edges[other.edge]?.outbound !== mine) return false;
  }
  return true;
}

/** True when the lane against the car's way is clear from `from` to `to` meters along its edge. */
function oncomingClear(car: CarState, world: TrafficWorld, from: number, to: number): boolean {
  const edge = edgeOf(world.network, car.edge);
  for (const other of world.cars) {
    if (other === car || !other.active) continue;
    if (other.edge !== edge.opposite && other.mode !== 'turn' && other.mode !== 'rejoin') continue;
    projectOnEdge(edge, other.x, other.z, PROJECTION);
    if (PROJECTION.s + other.spec.halfLength > from && PROJECTION.s - other.spec.halfLength < to) {
      if (Math.abs(PROJECTION.lateral) < 6) return false;
    }
  }
  // The player's vehicle or anyone else moving in the other lane.
  for (let index = 0; index < world.obstacleCount; index += 1) {
    const obstacle = world.obstacles[index];
    if (obstacle === undefined || obstacle.owner >= 0) continue;
    if (obstacle.speed < STANDING_SPEED) continue;
    projectOnEdge(edge, obstacle.x, obstacle.z, PROJECTION);
    if (PROJECTION.s > from - 10 && PROJECTION.s < to && PROJECTION.lateral > 0) return false;
  }
  return true;
}

/**
 * True when the planned way around clears every circle of the body passed by
 * `PASS_LAG_METERS` all along where the car's body runs beside it.
 */
function passClear(car: CarState, world: TrafficWorld, edge: TrafficEdge): boolean {
  const { halfLength, halfWidth } = car.spec;
  for (let index = 0; index < world.obstacleCount; index += 1) {
    const part = world.obstacles[index];
    if (part?.group !== car.passGroup) continue;
    projectOnEdge(edge, part.x, part.z, PROJECTION);
    const reach = halfLength + part.radius + 0.5;
    for (let s = PROJECTION.s - reach; s <= PROJECTION.s + reach; s += 0.5) {
      if (passShift(car, s) - PROJECTION.lateral - part.radius - halfWidth < PASS_LAG_METERS) {
        return false;
      }
    }
  }
  return true;
}

/**
 * Starts a pass around a standing obstacle when the car has waited long enough, the road has a
 * lane the other way, the junction and the bridge are not near, and the oncoming lane and the
 * way around are free. Returns true when it started one.
 */
function tryPass(car: CarState, world: TrafficWorld, edge: TrafficEdge, hit: PathHit): boolean {
  const obstacle = world.obstacles[hit.index];
  if (obstacle === undefined || edge.kind !== 'lane') return false;
  const wait = PASS_AFTER_SECONDS[obstacle.kind];
  if (wait === undefined || car.blockedFor < wait || obstacle.speed >= STANDING_SPEED) {
    return false;
  }
  const offset = valueOnEdge(edge, edge.offsets, car.s, car.segment);
  if (offset < SINGLE_LANE_OFFSET_METERS) return false;
  const ahead = car.s + car.spec.halfLength + Math.max(hit.distance, 0) + obstacle.radius;
  if (edge.length - ahead < NO_PASS_METERS) return false;
  const zone = edge.zone;
  if (zone !== undefined && ahead > zone.start - NO_PASS_METERS && car.s < zone.end) return false;
  // How far left the car must move: past the left side of every circle of the body, with room
  // to spare, and how far along the lane the body reaches.
  let shift = -Infinity;
  let end = -Infinity;
  for (let index = 0; index < world.obstacleCount; index += 1) {
    const part = world.obstacles[index];
    if (part === undefined || (index !== hit.index && part.group !== obstacle.group)) continue;
    projectOnEdge(edge, part.x, part.z, PROJECTION);
    shift = Math.max(shift, PROJECTION.lateral + part.radius + car.spec.halfWidth + PASS_CLEARANCE);
    end = Math.max(end, PROJECTION.s + part.radius + car.spec.halfLength + 3);
  }
  // Never more than into the middle of the other lane, a little onto its shoulder at most.
  if (shift <= 0 || shift > offset * 2 + 0.3) return false;
  if (end + PASS_RAMP_METERS > edge.length - NO_PASS_METERS) return false;
  if (!oncomingClear(car, world, car.s - car.spec.halfLength, end + ONCOMING_CLEAR_METERS)) {
    return false;
  }
  // The way around must clear the body passed and be free of everything else.
  car.avoidTarget = shift;
  car.avoidStart = car.s;
  car.avoidEnd = end;
  car.passGroup = obstacle.group;
  // Stopped close behind it: the way around starts already part out, a sharper swing.
  if (!passClear(car, world, edge) && Math.abs(car.speed) < STANDING_SPEED) {
    car.avoidStart = car.s - CLOSE_START_METERS;
  }
  samplePath(car, world.network);
  const around = firstHit(car, world, car.passGroup, { distance: Infinity, index: -1 });
  if (!passClear(car, world, edge) || around.distance < end + PASS_RAMP_METERS - car.s) {
    car.avoidTarget = 0;
    car.passGroup = NO_GROUP;
    samplePath(car, world.network);
    return false;
  }
  return true;
}

/** Steers the front wheels toward a point with pure pursuit from the rear axle. */
function pursue(car: CarState, targetX: number, targetZ: number, dt: number): void {
  const { spec } = car;
  const rear = rearAxle(spec);
  const rx = car.x + Math.sin(car.heading) * rear;
  const rz = car.z + Math.cos(car.heading) * rear;
  const dx = targetX - rx;
  const dz = targetZ - rz;
  const distance = Math.hypot(dx, dz);
  let wanted = 0;
  if (distance > 0.5) {
    const alpha = wrapAngle(Math.atan2(dx, dz) - car.heading);
    wanted = Math.atan2(2 * carWheelbase(spec) * Math.sin(alpha), distance);
  }
  wanted = Math.max(-MAX_STEER, Math.min(MAX_STEER, wanted));
  car.steer = approach(car.steer, wanted, STEER_RATE * dt);
}

/** Moves the car on to the next edge once its middle passed the end of this one. */
function advanceEdge(car: CarState, network: TrafficNetwork): void {
  for (let guard = 0; guard < 3; guard += 1) {
    const edge = edgeOf(network, car.edge);
    if (car.s < edge.length || car.next < 0) return;
    if (edge.end === 'junction' && !car.granted) return;
    const next = edgeOf(network, car.next);
    projectOnEdge(next, car.x, car.z, PROJECTION);
    car.edge = next.id;
    car.s = Math.max(0, PROJECTION.s);
    car.segment = PROJECTION.segment;
    car.lateral = PROJECTION.lateral;
    // Off the link: the junction is free again for the others.
    if (edge.kind === 'link') car.granted = false;
    car.arrivedAt = -1;
    car.next = -1;
    car.avoid = 0;
    car.avoidTarget = 0;
  }
}

/** One step of a car driving its lane. */
function drive(car: CarState, world: TrafficWorld, dt: number, events: CarEvents): void {
  const { network, time } = world;
  const { spec } = car;
  // Giving way to a car it blocked and that blocked it (`traffic-unstick.ts`).
  if (backingOff(car)) {
    backOffStep(car, world, dt);
    return;
  }
  let edge = edgeOf(network, car.edge);
  if (edge.length - car.s < 70) chooseNext(car, edge, world);

  // A pass is over once the car is back in its lane.
  if (car.avoidTarget !== 0 && car.s > car.avoidEnd + PASS_RAMP_METERS) {
    car.avoidTarget = 0;
    car.passGroup = NO_GROUP;
  }
  car.avoid = passShift(car, car.s);
  // The path as the car drives it: for the steering and for what lies on it.
  samplePath(car, network);
  const look = Math.min(14, Math.max(4.5, 3.5 + car.speed * 0.7));
  const k = Math.min(PATH_SAMPLES - 1, look / PATH_STEP_METERS);
  const k0 = Math.floor(k);
  const k1 = Math.min(PATH_SAMPLES - 1, k0 + 1);
  const share = k - k0;
  const x0 = car.pathX[k0] ?? car.x;
  const z0 = car.pathZ[k0] ?? car.z;
  const steerX = x0 + ((car.pathX[k1] ?? x0) - x0) * share;
  const steerZ = z0 + ((car.pathZ[k1] ?? z0) - z0) * share;

  // The speed this stretch allows, slower before a bend ahead.
  let target = Infinity;
  for (let k = 0; k < PATH_SAMPLES; k += 1) {
    const s = car.s + k * PATH_STEP_METERS;
    const limit =
      s <= edge.length || car.next < 0
        ? valueOnEdge(edge, edge.limits, Math.min(s, edge.length), car.segment)
        : valueOnEdge(edgeOf(network, car.next), edgeOf(network, car.next).limits, s - edge.length);
    target = Math.min(target, Math.sqrt(limit * limit + 2 * COMFORT_BRAKE * k * PATH_STEP_METERS));
  }
  if (car.avoidTarget !== 0) {
    target = Math.min(target, PASS_SPEED);
    // The body passed moved into the way: wait until it is clear again.
    if (!passClear(car, world, edge)) target = 0;
  }

  // The stop line of the junction: stop, wait a moment, go when the way is free.
  if (edge.end === 'junction' && !car.granted) {
    // Set back from where the links begin, clear of the turns into this road (`junction-turns.ts`).
    const toLine = edge.length - car.s - spec.halfLength - WAIT_SETBACK_METERS;
    target = Math.min(target, stopSpeed(toLine, COMFORT_BRAKE));
    if (toLine < AT_LINE_METERS && Math.abs(car.speed) < 0.3) {
      if (car.arrivedAt < 0) car.arrivedAt = time;
      // The road it meant to take jammed meanwhile, or something stands in its way across (the
      // player's vehicle parked in the exit): take another, or wait at the line.
      const nextLink = car.next >= 0 ? network.edges[car.next] : undefined;
      if (
        nextLink !== undefined &&
        (leadsIntoJam(world, car.next) || !wayFree(car, world, nextLink, 0))
      ) {
        car.next = pickOpenLink(car, world, edge, world.random());
      }
      if (
        time - car.arrivedAt >= STOP_HOLD_SECONDS &&
        car.next >= 0 &&
        junctionFree(car, world, car.next)
      ) {
        car.granted = true;
      }
    }
  }

  // The end of the lane: stop and turn around.
  if (edge.end === 'turnaround') {
    const toEnd = edge.length - car.s;
    target = Math.min(target, stopSpeed(toEnd - 0.3, COMFORT_BRAKE));
    if (toEnd < 0.8 && Math.abs(car.speed) < 0.3) {
      startKTurn(car, network);
      return;
    }
  }

  // The old bridge: one direction at a time.
  const zone = edge.zone;
  if (zone !== undefined) {
    const front = car.s + spec.halfLength;
    if (car.zoneClaim === zone.index && car.s - spec.halfLength > zone.end) car.zoneClaim = -1;
    if (car.zoneClaim !== zone.index && front < zone.start + 0.5) {
      const toZone = zone.start - front;
      // Waiting where the lanes are still apart, so a car coming out passes it.
      const hold = zoneHoldMeters(edge);
      if (toZone < ZONE_CLAIM_METERS + hold) {
        if (zoneFree(car, world, zone.index)) car.zoneClaim = zone.index;
        else {
          target = Math.min(target, stopSpeed(toZone - hold, COMFORT_BRAKE));
          // The other direction never clears the stretch (the player stands in it): turn back.
          if (
            car.stuckFor > GIVE_UP_SECONDS &&
            turnRoom(car, world, valueOnEdge(edge, edge.offsets, car.s, car.segment)) &&
            startKTurn(car, network)
          ) {
            return;
          }
        }
      }
    }
  }

  // Whatever lies on the path.
  // The body being passed is watched by `passClear`; everything else on the path stops the car.
  const hit = firstHit(car, world, car.avoidTarget !== 0 ? car.passGroup : NO_GROUP, HIT);
  const obstacle = hit.index >= 0 ? world.obstacles[hit.index] : undefined;
  let held = false;
  if (obstacle !== undefined) {
    // A car turning around in front gets room to swing back; one pulling out to pass leaves
    // room behind it to see what it passes and pull out too.
    const ahead = obstacle.owner >= 0 ? world.cars[obstacle.owner] : undefined;
    const roomy =
      ahead !== undefined &&
      (ahead.mode === 'turn' || ahead.mode === 'rejoin' || ahead.avoidTarget !== 0);
    const room = hit.distance - (roomy ? TURN_KEEP_METERS : STOP_GAPS[obstacle.kind]);
    const limit = stopSpeed(room, COMFORT_BRAKE);
    if (limit < target) {
      target = limit;
      held = limit < 0.5 && hit.distance < (roomy ? TURN_KEEP_METERS + 4 : 10);
    }
  }
  car.waitOn = held && obstacle !== undefined ? obstacle.owner : -1;
  if (held && obstacle !== undefined) {
    car.blockedFor = car.blocker === obstacle.kind ? car.blockedFor + dt : dt;
    car.blocker = obstacle.kind;
    if (
      (obstacle.kind === 'player' || obstacle.kind === 'vehicle') &&
      car.blockedFor >= HONK_AFTER_SECONDS &&
      time - car.honkAt >= HONK_EVERY_SECONDS
    ) {
      car.honkAt = time;
      events.honk = true;
    }
    if (car.avoidTarget === 0) tryPass(car, world, edge, hit);
    // Shut in the junction by something standing in its way: another way across, or back out.
    if (rerouteHeld(car, world, obstacle)) return;
    // A wait that does not end: two cars that block each other, one backs off.
    if (shouldBackOff(car, world)) {
      car.backOff = BACK_OFF_METERS;
      backOffStep(car, world, dt);
      return;
    }
    // Stopped too close to something standing to pull out around it (it came out from behind a
    // car that passed it): back off to the gap.
    const short = roomToPass(car, world, obstacle, hit.distance);
    if (short > 0) {
      car.backOff = short;
      backOffStep(car, world, dt);
      return;
    }
    // Held by something that never moves, or behind a car held as long: turn around and drive
    // back, once the road around is free to turn in.
    const front = obstacle.kind === 'car' ? world.cars[obstacle.owner] : undefined;
    if (
      car.blockedFor > GIVE_UP_SECONDS &&
      edge.kind === 'lane' &&
      (obstacle.kind !== 'car' || (front?.stuckFor ?? 0) > GIVE_UP_SECONDS) &&
      turnRoom(car, world, valueOnEdge(edge, edge.offsets, car.s, car.segment)) &&
      startKTurn(car, network)
    ) {
      return;
    }
  } else {
    car.blockedFor = 0;
    car.blocker = undefined;
  }

  if (car.hold > 0) {
    car.hold -= dt;
    target = 0;
  }

  // Speed: gentle acceleration, braking as hard as the gap needs.
  const urgent = hit.distance < 1.5;
  const brake = urgent ? EMERGENCY_BRAKE : Math.max(COMFORT_BRAKE, (car.speed * car.speed) / 8);
  const before = car.speed;
  car.speed =
    target >= car.speed
      ? Math.min(target, car.speed + ACCELERATION * dt)
      : Math.max(target, car.speed - brake * dt);
  car.speed = Math.max(0, car.speed);
  car.braking = car.speed < before - 0.5 * dt || (car.speed < 0.2 && target < 0.2);

  // Steering: through the junction the rear axle follows the turn's own curve (`junction-turns.ts`);
  // elsewhere a point ahead on the path, farther at speed.
  const turnWheels = car.avoidTarget === 0 ? turnSteer(car, edge) : Number.NaN;
  if (Number.isNaN(turnWheels)) pursue(car, steerX, steerZ, dt);
  else car.steer = approach(car.steer, turnWheels, STEER_RATE * dt);
  moveCar(car, dt);

  // Where the car is now along its edge, and on to the next one past the end.
  edge = edgeOf(network, car.edge);
  projectOnEdge(edge, car.x, car.z, PROJECTION, car.segment);
  car.s = PROJECTION.s;
  car.segment = PROJECTION.segment;
  car.lateral = PROJECTION.lateral;
  advanceEdge(car, network);
}

/**
 * One step of a car: its lane, its turn at a lane's end, or nothing while it tumbles after a
 * crash (the physics move it then). `events` collects what the scene should play.
 */
export function stepCar(car: CarState, world: TrafficWorld, dt: number, events: CarEvents): void {
  if (!car.active) return;
  if (car.mode === 'crash') {
    car.waitOn = -1;
    car.backOff = 0;
    return;
  }
  if (car.mode === 'turn') kTurnStep(car, world, dt);
  else if (car.mode === 'rejoin') rejoinStep(car, world, dt, junctionFree);
  else drive(car, world, dt, events);
  trackStuck(car, dt);
}

/**
 * After a crash the car drives on when it stands upright near a lane or a junction link: it is
 * put on the nearest one that runs its way (`findTrack`), waits a moment, and steers back onto it,
 * backing and turning in a few legs when it was knocked across (`rejoin.ts`). On a link it holds
 * the junction until it is across. Returns false when nothing is near (it stays a wreck).
 */
export function resumeDriving(car: CarState, network: TrafficNetwork, upright: number): boolean {
  if (upright < 0.85 || !findTrack(car, network, TRACK)) return false;
  car.mode = 'drive';
  car.edge = TRACK.edge;
  car.s = TRACK.s;
  car.segment = TRACK.segment;
  car.lateral = TRACK.lateral;
  car.next = -1;
  car.speed = 0;
  car.steer = 0;
  car.avoid = 0;
  car.avoidTarget = 0;
  car.arrivedAt = -1;
  car.granted = edgeOf(network, TRACK.edge).kind === 'link';
  car.zoneClaim = -1;
  car.blockedFor = 0;
  car.blocker = undefined;
  car.waitOn = -1;
  car.stuckFor = 0;
  car.backOff = 0;
  // A moment to collect itself; less when it has to manoeuvre anyway.
  car.hold = beginRejoin(car, TRACK.error) ? RESUME_HOLD_SECONDS / 2 : RESUME_HOLD_SECONDS;
  return true;
}

/** Takes a car off the road: it stops holding the junction or the bridge. */
export function parkCar(car: CarState): void {
  car.active = false;
  car.granted = false;
  car.arrivedAt = -1;
  car.zoneClaim = -1;
  car.speed = 0;
  car.braking = false;
  car.waitOn = -1;
  car.stuckFor = 0;
  car.backOff = 0;
}
