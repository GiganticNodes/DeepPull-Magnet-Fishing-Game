import { forwardOf, type Place, type Pose } from '../world-layout.ts';

/**
 * Getting in and out of the vehicle on foot: how close the player has to stand to take the
 * wheel, and where the player stands after getting out (beside the driver's door, facing the
 * way the vehicle faces). Pure; presentation only, the chain never sees either.
 */

/** The player takes the wheel from up to this far past the vehicle's ends, in meters. */
export const GET_IN_MARGIN_METERS = 1.6;

/** The player gets out this far beside the vehicle's side, in meters. */
export const DOOR_CLEARANCE_METERS = 0.7;

/** The label of the prompt beside a parked vehicle. */
export const GET_IN_LABEL = 'Drive';

/** How close the player has to stand to the middle of a vehicle of this length to get in. */
export function getInReach(length: number): number {
  return length / 2 + GET_IN_MARGIN_METERS;
}

/**
 * Where the player stands after getting out: on the driver's side (the left, the vehicles are
 * left hand drive), clear of the body, facing the way the vehicle faces.
 */
export function driverDoorPose(vehicle: Pose, width: number): Pose {
  const forward = forwardOf(vehicle.heading);
  // The left of someone facing along `forward` (y up): forward turned a quarter to the left.
  const left: Place = { x: forward.z, z: -forward.x };
  const side = width / 2 + DOOR_CLEARANCE_METERS;
  return { x: vehicle.x + left.x * side, z: vehicle.z + left.z * side, heading: vehicle.heading };
}
