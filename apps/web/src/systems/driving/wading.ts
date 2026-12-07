import type { RapierRigidBody } from '../../engine/physics/rapier.ts';

import type { VehicleController } from './vehicle-controller.ts';
import type { VehicleSpec } from './vehicle-specs.ts';
import {
  HEAVE_DAMPING,
  NO_RESISTANCE,
  TURN_DAMPING,
  buoyancy,
  createWaterEngine,
  heaveDamping,
  resetWaterEngine,
  stepWaterEngine,
  vehicleDepth,
  waterBand,
  waterDrive,
  waterResistance,
  waterSlowing,
  type MutableWaterResistance,
  type WaterBand,
  type WaterDrive,
  type WaterEngine,
  type WaterResistance,
} from './water-drag.ts';

/**
 * The water on the player's vehicle in the physics step (`vehicle-step.ts`): it measures the
 * depth at the wheels and the body, runs the engine in the water, and pushes the body with the
 * water's resistance and lift. The rules are pure in `water-drag.ts`; this module only reads the
 * Rapier body and controller and applies their answers. Presentation only: nothing here touches
 * the chain or confidential state.
 */

/** The most wheels a vehicle has (the crane's six). */
const MAX_WHEELS = 8;

/** What the water does to the vehicle, kept between steps. One exists per vehicle machine. */
export interface WadeState {
  readonly engine: WaterEngine;
  /** The water's surface at the body, or undefined over dry ground. */
  level: number | undefined;
  /** The water over the ground under the body (its origin), meters; 0 when dry. */
  bodyDepth: number;
  /** The depth the bands read: the deeper of the body's and the mean of the wheels'. */
  depth: number;
  band: WaterBand;
  resistance: WaterResistance;
  /** Scratch: the resistance in water, refilled every step (`resistance` points at it then). */
  readonly wetResistance: MutableWaterResistance;
  /** Scratch: the water over the ground under each wheel. */
  readonly wheels: number[];
}

export function createWadeState(): WadeState {
  return {
    engine: createWaterEngine(),
    level: undefined,
    bodyDepth: 0,
    depth: 0,
    band: 'dry',
    resistance: NO_RESISTANCE,
    wetResistance: { ...NO_RESISTANCE },
    wheels: [],
  };
}

/** Back to dry ground with the engine running (a placement, a recovery). */
export function resetWade(state: WadeState): void {
  resetWaterEngine(state.engine);
  state.level = undefined;
  state.bodyDepth = 0;
  state.depth = 0;
  state.band = 'dry';
  state.resistance = NO_RESISTANCE;
  noteVehicleWater(state);
}

/** The water's surface at a point, or undefined where there is no water. */
export type LevelAt = (x: number, z: number) => number | undefined;

/**
 * Measures the water at the body and under every wheel: a wheel on the ground stands where its
 * ray met it; a wheel in the air stands at the bottom of its tire with the spring at rest.
 */
export function measureWater(
  state: WadeState,
  chassis: RapierRigidBody,
  controller: VehicleController | undefined,
  spec: VehicleSpec,
  wheelCount: number,
  levelAt: LevelAt,
): void {
  const at = chassis.translation();
  const level = levelAt(at.x, at.z);
  state.level = level;
  state.bodyDepth = level === undefined ? 0 : Math.max(0, level - at.y);
  const depths = state.wheels;
  depths.length = 0;
  if (controller !== undefined) {
    for (let index = 0; index < Math.min(wheelCount, MAX_WHEELS); index += 1) {
      let x: number;
      let y: number;
      let z: number;
      const contact = controller.wheelIsInContact(index)
        ? controller.wheelContactPoint(index)
        : null;
      if (contact !== null) {
        ({ x, y, z } = contact);
      } else {
        const hard = controller.wheelHardPoint(index);
        if (hard === null) continue;
        x = hard.x;
        z = hard.z;
        y = hard.y - spec.suspension.restLength - spec.wheelRadius;
      }
      const wheelLevel = levelAt(x, z);
      depths.push(wheelLevel === undefined ? 0 : Math.max(0, wheelLevel - y));
    }
  }
  state.depth = vehicleDepth(state.bodyDepth, depths);
}

/**
 * Runs the engine in the water for one step and returns what is left of the drive. Call after
 * `measureWater`.
 *
 * @param throttle The driver's throttle, -1 to 1 (0 while nobody drives).
 * @param speed The forward speed, m/s.
 * @param random Draws from 0 to 1 (the chance of a stall).
 */
export function stepWade(
  state: WadeState,
  spec: VehicleSpec,
  throttle: number,
  speed: number,
  step: number,
  random: () => number,
): WaterDrive {
  stepWaterEngine(state.engine, spec, state.depth, throttle, speed, step, random);
  state.band = waterBand(spec, state.depth, state.engine.drowned);
  state.resistance = waterResistance(spec, state.depth, state.wetResistance);
  return waterDrive(spec, state.depth, state.engine.stalled);
}

// Scratch impulse: one vehicle exists, and nothing here allocates.
const IMPULSE = { x: 0, y: 0, z: 0 };
const SPIN = { x: 0, y: 0, z: 0 };
const SLOWING = { x: 0, z: 0 };

/**
 * Pushes the body for one step: the water's resistance against its motion over the ground, its
 * lift once the water is over the doors, and while it floats the water stilling its bobbing and
 * turning. Call before the world steps.
 */
export function pushWater(
  state: WadeState,
  chassis: RapierRigidBody,
  spec: VehicleSpec,
  step: number,
): void {
  if (state.depth <= 0) return;
  const mass = chassis.mass();
  const velocity = chassis.linvel();
  const slowing = waterSlowing(state.resistance, velocity, step, SLOWING);
  const lift = buoyancy(spec, state.bodyDepth, state.engine.flooded);
  IMPULSE.x = mass * slowing.x;
  IMPULSE.y = mass * lift * step;
  IMPULSE.z = mass * slowing.z;
  if (lift > 0) {
    // Afloat, the water stills the body's rise and fall and its turning.
    IMPULSE.y -= mass * velocity.y * heaveDamping(HEAVE_DAMPING, step);
    const spin = chassis.angvel();
    const keep = 1 - heaveDamping(TURN_DAMPING, step);
    SPIN.x = spin.x * keep;
    SPIN.y = spin.y * keep;
    SPIN.z = spin.z * keep;
    chassis.setAngvel(SPIN, true);
  }
  if (IMPULSE.x !== 0 || IMPULSE.y !== 0 || IMPULSE.z !== 0) chassis.applyImpulse(IMPULSE, true);
}

/** The share of the tires' grip the wet bed leaves. */
export function wadeGrip(state: WadeState): number {
  return state.resistance.grip;
}

/**
 * Measures the water at a vehicle nobody drives (its body only: it stands still) and keeps the
 * readout up to date, so the recovery and the effects know a vehicle left in deep water.
 */
export function restWade(
  state: WadeState,
  chassis: RapierRigidBody,
  spec: VehicleSpec,
  levelAt: LevelAt,
): void {
  measureWater(state, chassis, undefined, spec, 0, levelAt);
  state.band = waterBand(spec, state.depth, state.engine.drowned);
  noteVehicleWater(state);
}

/**
 * The vehicle in the water as the sounds and the effects read it, written by the physics step
 * without React (the pattern of `vehicleTelemetry`). Public, purely visual facts.
 */
export interface VehicleWater {
  /** The water's surface at the body, NaN over dry ground. */
  level: number;
  /** The depth the bands read, meters. */
  depth: number;
  band: WaterBand;
  /** The engine is off in the water (stalled or drowned). */
  stalled: boolean;
  /** How many times the engine stopped in the water, and restarted. */
  stalls: number;
  restarts: number;
}

export const vehicleWater: VehicleWater = {
  level: NaN,
  depth: 0,
  band: 'dry',
  stalled: false,
  stalls: 0,
  restarts: 0,
};

/** Writes the readout from the state of this step. */
export function noteVehicleWater(state: WadeState): void {
  vehicleWater.level = state.level ?? NaN;
  vehicleWater.depth = state.depth;
  vehicleWater.band = state.band;
  vehicleWater.stalled = state.engine.stalled;
  vehicleWater.stalls = state.engine.stalls;
  vehicleWater.restarts = state.engine.restarts;
}
