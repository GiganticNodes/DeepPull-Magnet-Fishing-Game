import type { RapierContext } from '@react-three/rapier';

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

/** The controller as `@react-three/rapier` creates it, without a direct Rapier dependency. */
export type VehicleController = ReturnType<RapierContext['world']['createVehicleController']>;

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

/** Lets the wheels go: no force, no brake, straight ahead. */
export function releaseWheels(controller: VehicleController, wheelCount: number): void {
  for (let index = 0; index < wheelCount; index += 1) {
    controller.setWheelEngineForce(index, 0);
    controller.setWheelBrake(index, 0);
    controller.setWheelSteering(index, 0);
  }
}
