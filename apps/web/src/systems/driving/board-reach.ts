import type { Place, Pose } from '../world-layout.ts';
import { toVehicleFrame, toWorld, type CabLayout } from './boarding.ts';

/**
 * Where the "Drive" prompt of a parked vehicle sits for the player on foot: the point of the
 * vehicle's body nearest to the player, so the reach counts from the body, not from its middle.
 * The way GTA does it, the vehicle is reached from any side whatever way the player faces
 * (`anyFacing` of the interactable): the figure walks around to the driver's door by itself.
 * Measured from the middle, a player at the door stood about 1.3 m away at a right angle and
 * got no prompt; with a facing rule, a player who walked up beside the car (sideways, or past
 * it) stood 1.5 to 2 m from the body looking away and got none either (bug 19). Pure;
 * presentation only.
 */

/** The player takes the wheel from up to this far from the vehicle's body, in meters. */
export const BOARD_REACH_METERS = 2.5;

/** The point of the vehicle's footprint (its body seen from above) nearest to `player`. */
export function nearestBodyPoint(layout: CabLayout, vehicle: Pose, player: Place): Place {
  const local = toVehicleFrame(vehicle, player.x, player.z);
  const x = Math.min(layout.halfWidth, Math.max(-layout.halfWidth, local.x));
  const z = Math.min(layout.halfLength, Math.max(-layout.halfLength, local.z));
  return toWorld(vehicle, x, z);
}
