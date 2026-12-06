import type { RapierWorld } from '../../engine/physics/rapier.ts';

import type { DriveCommand } from './handling.ts';
import {
  maxSuspensionForce,
  suspensionDamping,
  wheelMountHeight,
  wheelPlacements,
  type VehicleSpec,
  type WheelPlacement,
} from './vehicle-specs.ts';

/**
 * Sets up and drives Rapier's `DynamicRayCastVehicleController` (ADR 0006). The controller
 * casts one ray per wheel from the top of its spring down to the ground and pushes the chassis
 * with the springs, the engine, the brakes, and the tire grip.
 */

/** The controller as the physics world of the engine creates it (ADR 0010). */
export type VehicleController = ReturnType<RapierWorld['createVehicleController']>;

const UP_AXIS = 1;
const FORWARD_AXIS = 2;
/** Springs push along -Y: the wheels hang below the chassis. */
const SUSPENSION_DIRECTION = { x: 0, y: -1, z: 0 };
/**
 * The axle of every wheel. Rapier rolls a wheel along `ground normal x axle`, so with +Y up an
 * axle along -X drives the vehicle toward +Z, the way the models face.
 */
const AXLE = { x: -1, y: 0, z: 0 };
const SIDE_FRICTION_STIFFNESS = 1;
/** The ground grip share each controller's wheels were last given (`setGroundSlip`). */
const groundSlips = new WeakMap<VehicleController, number>();
/** A change of the ground grip smaller than this is not worth a call into the physics. */
const SLIP_CHANGE = 0.005;

/** Adds the wheels of a vehicle to a new controller. */
export function setUpWheels(controller: VehicleController, spec: VehicleSpec): void {
  controller.indexUpAxis = UP_AXIS;
  // The binding names this setter oddly: it sets the forward axis of the chassis.
  controller.setIndexForwardAxis = FORWARD_AXIS;
  const damping = suspensionDamping(spec.suspension);
  const maxForce = maxSuspensionForce(spec);
  const mount = wheelMountHeight(spec);
  wheelPlacements(spec).forEach((wheel, index) => {
    controller.addWheel(
      { x: wheel.x, y: mount, z: wheel.z },
      SUSPENSION_DIRECTION,
      AXLE,
      spec.suspension.restLength,
      spec.wheelRadius,
    );
    controller.setWheelSuspensionStiffness(index, spec.suspension.stiffness);
    controller.setWheelSuspensionCompression(index, damping.compression);
    controller.setWheelSuspensionRelaxation(index, damping.relaxation);
    controller.setWheelMaxSuspensionTravel(index, spec.suspension.travel);
    controller.setWheelMaxSuspensionForce(index, maxForce);
    controller.setWheelFrictionSlip(index, spec.frictionSlip);
    controller.setWheelSideFrictionStiffness(index, SIDE_FRICTION_STIFFNESS);
  });
  groundSlips.set(controller, 1);
}

/**
 * Hands a command to the wheels. Every wheel drives and brakes; the steered axles turn by
 * their share of `steering`.
 */
export function applyCommand(
  controller: VehicleController,
  wheels: readonly WheelPlacement[],
  command: DriveCommand,
  steering: number,
): void {
  for (let index = 0; index < wheels.length; index += 1) {
    controller.setWheelEngineForce(index, command.engineForce);
    controller.setWheelBrake(index, command.brake);
    controller.setWheelSteering(index, steering * (wheels[index]?.steer ?? 0));
  }
}

/**
 * Gives the tires the grip of the ground under them: their road grip (`spec.frictionSlip`)
 * times `share` (`slip` of the ground, 1 on asphalt), so that a vehicle slides wider on grass.
 */
export function setGroundSlip(
  controller: VehicleController,
  spec: VehicleSpec,
  wheelCount: number,
  share: number,
): void {
  const last = groundSlips.get(controller);
  if (last !== undefined && Math.abs(last - share) < SLIP_CHANGE) return;
  groundSlips.set(controller, share);
  for (let index = 0; index < wheelCount; index += 1) {
    controller.setWheelFrictionSlip(index, spec.frictionSlip * share);
  }
}

/**
 * The largest share of a tire's grip the last update used, over the wheels on the ground: the
 * drive's and the bend's impulse over the most the spring's load lets the tire hold (its force
 * times the friction slip, Rapier's own limit). About 0 to 1; past 1 the tire slides. A readout
 * for the telemetry: it changes nothing.
 */
export function tireGripUsed(
  controller: VehicleController,
  wheelCount: number,
  step: number,
): number {
  let most = 0;
  for (let index = 0; index < wheelCount; index += 1) {
    if (!controller.wheelIsInContact(index)) continue;
    const hold =
      (controller.wheelSuspensionForce(index) ?? 0) *
      (controller.wheelFrictionSlip(index) ?? 0) *
      step;
    if (!(hold > 0)) continue;
    const used = Math.hypot(
      controller.wheelForwardImpulse(index) ?? 0,
      controller.wheelSideImpulse(index) ?? 0,
    );
    most = Math.max(most, used / hold);
  }
  return most;
}

/** Lets the wheels go: no force, no brake, straight ahead. */
export function releaseWheels(controller: VehicleController, wheelCount: number): void {
  for (let index = 0; index < wheelCount; index += 1) {
    controller.setWheelEngineForce(index, 0);
    controller.setWheelBrake(index, 0);
    controller.setWheelSteering(index, 0);
  }
}
