import { DRIVE_SECONDS_PER_KM, type ToolClass } from '@deeppull/game-data';

import type { ModelSlotId } from '../../assets/manifest.ts';

/**
 * Sizes and handling of the vehicles (PRD 8.2, 15.3 group 6). These are client presentation
 * constants, not game data: the chain knows a vehicle class, its fuel, and its trips, and
 * nothing here changes an outcome. Sizes are those of real vehicles of each kind, in meters,
 * with the origin at the base center, +Z forward, and Y up (PRD 15.1).
 */

/** Gravity of the physics world, as `@react-three/rapier` sets it by default. */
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
  /** Acceleration from standstill on level ground at full throttle, m/sÂ². */
  readonly acceleration: number;
  /** Deceleration at full brake, m/sÂ². */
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
  wheelRadius: 0.31,
  wheelWidth: 0.2,
  track: 1.5,
  axles: [1.22, -1.23],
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
  wheelRadius: 0.38,
  wheelWidth: 0.26,
  track: 1.64,
  axles: [1.62, -1.62],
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
  wheelRadius: 0.52,
  wheelWidth: 0.34,
  track: 2.16,
  axles: [2.55, -1.6, -2.95],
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

/** The crane truck: two steered front axles, two at the back, the boom folded on top. */
const CRANE_TRUCK: VehicleSpec = {
  slot: 'crane-truck',
  width: 2.55,
  height: 3,
  length: 9.6,
  wheelRadius: 0.55,
  wheelWidth: 0.36,
  track: 2.19,
  axles: [3.4, 2.0, -2.4, -3.75],
  steeredAxles: 2,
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
  track: 2.13,
  axles: [2.25, -1.85],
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

/** Height of the top of the suspension above the ground: where each wheel's ray starts. */
export function wheelMountHeight(spec: VehicleSpec): number {
  return spec.wheelRadius + spec.suspension.restLength;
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
 * lower than the box, so that a vehicle leans in a bend but does not roll over on a road. The
 * inertia is that of a solid box of the vehicle's size.
 */
export function hullMass(spec: VehicleSpec): {
  readonly mass: number;
  readonly centerOfMassHeight: number;
  readonly inertia: readonly [x: number, y: number, z: number];
} {
  const { mass, width, height, length } = spec;
  return {
    mass,
    centerOfMassHeight: spec.wheelRadius,
    inertia: [
      (mass * (height * height + length * length)) / 12,
      (mass * (width * width + length * length)) / 12,
      (mass * (width * width + height * height)) / 12,
    ],
  };
}
