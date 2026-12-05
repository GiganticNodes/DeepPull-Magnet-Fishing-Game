import type { GroundPose } from './route.ts';

/**
 * A request to put the parked vehicle somewhere at once, taken by the vehicle's next physics
 * step (`stepVehicle`). Only a parked vehicle moves: during a trip the route and the chain decide
 * where it is, and the request is dropped. The development debug API uses it to bring the
 * vehicle beside the player (`spawnVehicle`, `docs/dev-debug.md`). Off chain, presentation
 * only.
 */
let requested: GroundPose | undefined;

/** Asks the vehicle's next step to stand the parked vehicle at `pose`. */
export function requestVehiclePlacement(pose: GroundPose): void {
  requested = pose;
}

/** Takes the pending request, once. */
export function takeVehiclePlacement(): GroundPose | undefined {
  const pose = requested;
  requested = undefined;
  return pose;
}
