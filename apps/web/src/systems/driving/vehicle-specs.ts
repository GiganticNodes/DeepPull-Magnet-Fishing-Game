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

/**
 * The model's own extent, measured on its GLB: across its mirrors, and from its base up to the
 * top of whatever rides on the roof (a rack, a light bar, a folded boom). What a bridge, a gate,
 * or a portal must clear; `width` and `height` of the shape are the body the hull follows.
 */
export interface VehicleExtent {
  readonly overallWidth: number;
  readonly overallHeight: number;
}

/** A vehicle the player drives: its shape and how it handles. */
export interface VehicleSpec extends VehicleShape, VehicleExtent {
  /** Height of the bottom of the body above the ground. */
  readonly clearance: number;
  /** Height of the collision box, from the clearance up: the frame and the lower body. */
  readonly hullHeight: number;
  readonly mass: number;
  /** Forward top speed on level asphalt in m/s, where the engine's governor cuts in. */
  readonly topSpeed: number;
  /** Reverse top speed in m/s. */
  readonly reverseSpeed: number;
  /**
   * Acceleration from standstill on level ground at full throttle, m/s²: the pull of the launch,
   * held until the engine's power runs out (`powertrain.ts`).
   */
  readonly acceleration: number;
  /** Power the engine delivers at the wheels, watts: what pulls past the launch. */
  readonly power: number;
  /**
   * Where each forward gear runs out, as a share of the top speed, lowest gear first; the last
   * is 1. The gearbox shifts up at the end of a gear and the pull steps down with it.
   */
  readonly gears: readonly number[];
  /** Seconds an upshift under throttle cuts the power. */
  readonly shiftSeconds: number;
  /** Drag coefficient times frontal area, m². */
  readonly dragArea: number;
  /** Engine braking in top gear with nothing pressed, m/s²; lower gears hold back more. */
  readonly engineBraking: number;
  /** Deceleration at full brake, m/s². */
  readonly braking: number;
  /**
   * The sideways acceleration full steering asks for at speed, m/s²: well under the tipping
   * point of the vehicle (half its track over the height of its center of mass, times g).
   */
  readonly cornerGrip: number;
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
  overallWidth: 2.23,
  overallHeight: 2.09,
  wheelRadius: 0.312,
  wheelWidth: 0.2,
  track: 1.377,
  axles: [0.965, -0.908],
  steeredAxles: 1,
  clearance: 0.2,
  hullHeight: 0.62,
  mass: 1_100,
  topSpeed: 110 * KMH,
  reverseSpeed: 26 * KMH,
  acceleration: 4.2,
  power: 55_000,
  gears: [0.2, 0.37, 0.56, 0.78, 1],
  shiftSeconds: 0.2,
  dragArea: 0.7,
  engineBraking: 0.45,
  braking: 9.5,
  cornerGrip: 11,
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
  overallWidth: 2.21,
  overallHeight: 2.21,
  wheelRadius: 0.434,
  wheelWidth: 0.26,
  track: 1.601,
  axles: [1.335, -1.05],
  steeredAxles: 1,
  clearance: 0.28,
  hullHeight: 0.63,
  mass: 2_100,
  topSpeed: 105 * KMH,
  reverseSpeed: 24 * KMH,
  acceleration: 3.7,
  power: 105_000,
  gears: [0.19, 0.35, 0.54, 0.76, 1],
  shiftSeconds: 0.24,
  dragArea: 0.95,
  engineBraking: 0.5,
  braking: 9,
  cornerGrip: 10,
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
  overallWidth: 2.87,
  overallHeight: 3.43,
  wheelRadius: 0.526,
  wheelWidth: 0.34,
  track: 1.834,
  axles: [2.189, -0.991, -2.042],
  steeredAxles: 1,
  clearance: 0.42,
  hullHeight: 0.9,
  mass: 8_500,
  topSpeed: 85 * KMH,
  reverseSpeed: 16 * KMH,
  acceleration: 2.2,
  power: 200_000,
  gears: [0.12, 0.22, 0.35, 0.5, 0.72, 1],
  shiftSeconds: 0.4,
  dragArea: 5.2,
  engineBraking: 0.55,
  braking: 7,
  cornerGrip: 6.5,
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
  overallWidth: 3.06,
  overallHeight: 3.88,
  wheelRadius: 0.6,
  wheelWidth: 0.36,
  track: 2.01,
  axles: [2.582, -1.236, -2.509],
  steeredAxles: 1,
  clearance: 0.45,
  hullHeight: 0.95,
  mass: 15_000,
  topSpeed: 75 * KMH,
  reverseSpeed: 14 * KMH,
  acceleration: 1.7,
  power: 260_000,
  gears: [0.11, 0.2, 0.32, 0.47, 0.7, 1],
  shiftSeconds: 0.45,
  dragArea: 6.2,
  engineBraking: 0.55,
  braking: 6.5,
  cornerGrip: 5.5,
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
export const TOW_TRUCK: VehicleShape & VehicleExtent = {
  slot: 'tow-truck',
  width: 2.45,
  height: 2.95,
  length: 6.8,
  overallWidth: 2.44,
  overallHeight: 2.75,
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
