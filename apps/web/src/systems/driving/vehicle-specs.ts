import { DRIVE_SECONDS_PER_KM, type ToolClass } from '@deeppull/game-data';

import type { ModelSlotId } from '../../assets/manifest.ts';

/**
 * Sizes and handling of the vehicles (PRD 8.2, 15.3 group 6). These are client presentation
 * constants, not game data: the chain knows a vehicle class, its fuel, and its trips, and
 * nothing here changes an outcome. Sizes are those of real vehicles of each kind, in meters,
 * with the origin at the base center, +Z forward, and Y up (PRD 15.1). The wheels (radius, track,
 * and axles) are those of the vehicle's model: its `wheel_*` nodes stand at these places, their
 * pivots on the hubs, so the controller's wheels roll exactly where the drawn tires touch the road.
 */

/** Gravity of the physics world (`WORLD_SETTINGS` of the engine, ADR 0010). */
export const GRAVITY = 9.81;

/** The normal pace of a drive (PRD 8.3): "Drive for me" follows the road at this speed. */
export const DRIVE_METERS_PER_SECOND = 1_000 / DRIVE_SECONDS_PER_KM;

/** One wheel set of a vehicle: what the body and the wheels look like. */
export interface VehicleShape {
  /** The model slot that replaces the placeholder once its file exists. */
  readonly slot: ModelSlotId;
  /** Outer size: across, up, along. */
  readonly width: number;
  readonly height: number;
  readonly length: number;
  readonly wheelRadius: number;
  readonly wheelWidth: number;
  /** Distance between the centers of a left and a right wheel. */
  readonly track: number;
  /** Positions of the axles along the vehicle, front first. */
  readonly axles: readonly number[];
  /** How many axles, from the front, steer. */
  readonly steeredAxles: number;
}

export interface Suspension {
  /** Length of the spring at rest, above the wheel. */
  readonly restLength: number;
  /** How far the spring may compress or extend from its rest length. */
  readonly travel: number;
  /**
   * Spring stiffness per kilogram of chassis (Rapier multiplies it by the mass): the static
   * sag of a vehicle on `n` wheels is `GRAVITY / (n * stiffness)`.
   */
  readonly stiffness: number;
}

/** A vehicle the player drives: its shape and how it handles. */
export interface VehicleSpec extends VehicleShape {
  /** Height of the bottom of the body above the ground. */
  readonly clearance: number;
  /** Height of the collision box, from the clearance up: the frame and the lower body. */
  readonly hullHeight: number;
  readonly mass: number;
  /** Forward top speed in m/s. */
  readonly topSpeed: number;
  /** Reverse top speed in m/s. */
  readonly reverseSpeed: number;
  /** Acceleration from standstill on level ground at full throttle, m/s². */
  readonly acceleration: number;
  /** Deceleration at full brake, m/s². */
  readonly braking: number;
  /** Largest angle of the front wheels, in radians. */
  readonly maxSteer: number;
  /** How fast the front wheels turn, in radians per second. */
  readonly steerRate: number;
  readonly suspension: Suspension;
  /** Grip of the tires: about the friction coefficient between tire and road. */
  readonly frictionSlip: number;
}

const KMH = 1 / 3.6;

/** The starter car: a small hatchback. */
const STARTER_CAR: VehicleSpec = {
  slot: 'starter-car',
  width: 1.7,
  height: 1.5,
  length: 3.9,
  wheelRadius: 0.312,
  wheelWidth: 0.2,
  track: 1.377,
  axles: [0.965, -0.908],
  steeredAxles: 1,
  clearance: 0.2,
  hullHeight: 0.62,
  mass: 1_100,
  topSpeed: 58 * KMH,
  reverseSpeed: 18 * KMH,
  acceleration: 3.2,
  braking: 7.5,
  maxSteer: 0.6,
  steerRate: 2.2,
  suspension: { restLength: 0.3, travel: 0.18, stiffness: 32 },
  frictionSlip: 2.6,
};

/** The pickup with its front winch. */
const PICKUP: VehicleSpec = {
  slot: 'pickup',
  width: 1.9,
  height: 1.7,
  length: 5.3,
  wheelRadius: 0.434,
  wheelWidth: 0.26,
  track: 1.601,
  axles: [1.335, -1.05],
  steeredAxles: 1,
  clearance: 0.28,
  hullHeight: 0.63,
  mass: 2_100,
  topSpeed: 55 * KMH,
  reverseSpeed: 16 * KMH,
  acceleration: 2.8,
  braking: 7,
  maxSteer: 0.55,
  steerRate: 2,
  suspension: { restLength: 0.35, travel: 0.22, stiffness: 30 },
  frictionSlip: 2.6,
};

/** The heavy truck with its hydraulic winch: a front axle and a tandem at the back. */
const HEAVY_TRUCK: VehicleSpec = {
  slot: 'heavy-truck',
  width: 2.5,
  height: 3,
  length: 7.6,
  wheelRadius: 0.526,
  wheelWidth: 0.34,
  track: 1.834,
  axles: [2.189, -0.991, -2.042],
  steeredAxles: 1,
  clearance: 0.42,
  hullHeight: 0.9,
  mass: 8_500,
  topSpeed: 52 * KMH,
  reverseSpeed: 12 * KMH,
  acceleration: 1.8,
  braking: 5.5,
  maxSteer: 0.5,
  steerRate: 1.6,
  suspension: { restLength: 0.4, travel: 0.22, stiffness: 36 },
  frictionSlip: 2.4,
};

/** The crane truck: a steered front axle, a tandem at the back, the boom folded on top. */
const CRANE_TRUCK: VehicleSpec = {
  slot: 'crane-truck',
  width: 2.55,
  height: 3,
  length: 9.6,
  wheelRadius: 0.6,
  wheelWidth: 0.36,
  track: 2.01,
  axles: [2.582, -1.236, -2.509],
  steeredAxles: 1,
  clearance: 0.45,
  hullHeight: 0.95,
  mass: 15_000,
  topSpeed: 50 * KMH,
  reverseSpeed: 10 * KMH,
  acceleration: 1.4,
  braking: 5,
  maxSteer: 0.45,
  steerRate: 1.4,
  suspension: { restLength: 0.4, travel: 0.2, stiffness: 40 },
  frictionSlip: 2.4,
};

/** The vehicle of each class: starter car, pickup, heavy truck, crane truck. */
export const VEHICLE_SPECS: Readonly<Record<ToolClass, VehicleSpec>> = {
  1: STARTER_CAR,
  2: PICKUP,
  3: HEAVY_TRUCK,
  4: CRANE_TRUCK,
};

/** The tow truck of the fuel station (PRD 8.3): never driven, only seen pulling a vehicle home. */
export const TOW_TRUCK: VehicleShape = {
  slot: 'tow-truck',
  width: 2.45,
  height: 2.95,
  length: 6.8,
  wheelRadius: 0.48,
  wheelWidth: 0.32,
  track: 1.774,
  axles: [1.848, -1.294],
  steeredAxles: 1,
};

/** Where a wheel sits on its vehicle, and how much of the steering angle it takes. */
export interface WheelPlacement {
  /** Across the vehicle: positive is the vehicle's left. */
  readonly x: number;
  /** Along the vehicle: positive is forward. */
  readonly z: number;
  /** 1 for the first axle, less for a second steered axle, 0 for the rest. */
  readonly steer: number;
}

/** A second steered axle turns less than the first, as on a real crane truck. */
const SECOND_AXLE_STEER = 0.6;

const placements = new WeakMap<VehicleShape, readonly WheelPlacement[]>();

/**
 * The wheels of a vehicle, left then right on each axle, front axle first. Built once per
 * shape, so that frame loops can call it freely.
 */
export function wheelPlacements(shape: VehicleShape): readonly WheelPlacement[] {
  let wheels = placements.get(shape);
  if (wheels === undefined) {
    const half = shape.track / 2;
    wheels = shape.axles.flatMap((z, axle) => {
      const steer = axle === 0 ? 1 : axle < shape.steeredAxles ? SECOND_AXLE_STEER : 0;
      return [
        { x: half, z, steer },
        { x: -half, z, steer },
      ];
    });
    placements.set(shape, wheels);
  }
  return wheels;
}

/** Distance between the first and the last axle. */
export function wheelbase(shape: VehicleShape): number {
  const first = shape.axles[0] ?? 0;
  const last = shape.axles.at(-1) ?? 0;
  return Math.abs(first - last);
}

/**
 * How far the springs compress under the vehicle's own weight, in meters. Every wheel carries
 * the same share (`hullMass` puts the center of mass over the middle of the axles), and Rapier
 * multiplies the stiffness by the chassis mass: `n * stiffness * mass * sag = mass * GRAVITY`.
 */
export function staticSag(spec: VehicleSpec): number {
  return GRAVITY / (spec.axles.length * 2 * spec.suspension.stiffness);
}

/** Length of each spring with the vehicle standing at rest: its rest length less the sag. */
export function restingSuspensionLength(spec: VehicleSpec): number {
  return spec.suspension.restLength - staticSag(spec);
}

/**
 * Height of the top of the suspension above the chassis origin: where each wheel's ray starts.
 * It is chosen so that, standing at rest with the springs sagged, the hubs are at `wheelRadius`
 * and the chassis origin (the model's base) on the ground, as the model was built: the tires
 * touch the road instead of sinking into it by the sag.
 */
export function wheelMountHeight(spec: VehicleSpec): number {
  return spec.wheelRadius + restingSuspensionLength(spec);
}

/** Middle of the axles along the vehicle: where the center of mass sits. */
export function axleCenter(shape: VehicleShape): number {
  if (shape.axles.length === 0) return 0;
  return shape.axles.reduce((sum, z) => sum + z, 0) / shape.axles.length;
}

/**
 * Damping of the suspension per kilogram of chassis, from the share of critical damping.
 * Compression is softer than rebound, as on a road vehicle.
 */
export function suspensionDamping(suspension: Suspension): {
  readonly compression: number;
  readonly relaxation: number;
} {
  const critical = 2 * Math.sqrt(suspension.stiffness);
  return { compression: 0.35 * critical, relaxation: 0.5 * critical };
}

/** The most force one spring may push with: four times its share of the vehicle's weight. */
export function maxSuspensionForce(spec: VehicleSpec): number {
  const wheels = spec.axles.length * 2;
  return (4 * spec.mass * GRAVITY) / wheels;
}

/**
 * Mass properties of the hull: the mass of the whole vehicle with its center at axle height,
 * lower than the box, so that a vehicle leans in a bend but does not roll over on a road, and
 * over the middle of the axles, so that every spring carries the same load and the vehicle
 * stands level. The inertia is that of a solid box of the vehicle's size.
 */
export function hullMass(spec: VehicleSpec): {
  readonly mass: number;
  readonly centerOfMassHeight: number;
  readonly centerOfMassZ: number;
  readonly inertia: readonly [x: number, y: number, z: number];
} {
  const { mass, width, height, length } = spec;
  return {
    mass,
    centerOfMassHeight: spec.wheelRadius,
    centerOfMassZ: axleCenter(spec),
    inertia: [
      (mass * (height * height + length * length)) / 12,
      (mass * (width * width + length * length)) / 12,
      (mass * (width * width + height * height)) / 12,
    ],
  };
}
