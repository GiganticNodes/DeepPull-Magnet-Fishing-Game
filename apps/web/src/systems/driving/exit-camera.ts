import { forwardOf, type Pose } from '../world-layout.ts';
import { exitEnd, toWorld, type BoardingPlan } from './boarding.ts';

/**
 * The camera while the player gets out of the vehicle: the chase view turns into the on foot
 * view over the whole sequence (under a second out of the driver's door), the way it does the other way round when the player gets in,
 * so the view never cuts when the on foot camera takes over (`exitCameraHandoff`). Pure.
 */

/** The on foot camera (`PlayerRig`): meters behind the player, its pitch, and its height of aim. */
export const ON_FOOT_CAMERA: {
  readonly distance: number;
  readonly pitch: number;
  readonly aimHeight: number;
} = { distance: 5.2, pitch: 0.34, aimHeight: 1.45 };

interface Writable3 {
  x: number;
  y: number;
  z: number;
}

/**
 * Where the on foot camera stands (`position`) and what it looks at (`look`), at rest behind a
 * player whose feet are at `feet`, with the orbit turned to `yaw`.
 */
export function onFootView(
  feet: { readonly x: number; readonly y: number; readonly z: number },
  yaw: number,
  position: Writable3,
  look: Writable3,
): void {
  const forward = forwardOf(yaw);
  const back = Math.cos(ON_FOOT_CAMERA.pitch) * ON_FOOT_CAMERA.distance;
  look.x = feet.x;
  look.y = feet.y + ON_FOOT_CAMERA.aimHeight;
  look.z = feet.z;
  position.x = look.x - forward.x * back;
  position.y = look.y + Math.sin(ON_FOOT_CAMERA.pitch) * ON_FOOT_CAMERA.distance;
  position.z = look.z - forward.z * back;
}

/**
 * Where the player will stand up out of the vehicle at `vehicle` (its chassis origin, on its
 * ground): the end of the exit `plan` (the door it gets out of, or where it climbs out), on the
 * ground there, in the world.
 */
export function exitFeet(
  plan: BoardingPlan,
  vehicle: Pose & { readonly y: number },
): { readonly x: number; readonly y: number; readonly z: number } {
  const end = exitEnd(plan);
  const at = toWorld(vehicle, end.x, end.z);
  return { x: at.x, y: vehicle.y + plan.endRise, z: at.z };
}

/**
 * How far the view has turned from the chase camera's to the on foot camera's, `elapsed`
 * seconds into getting out: 0 at the start, 1 at the end, easing in and out.
 */
export function exitViewShare(plan: BoardingPlan, elapsed: number): number {
  if (plan.kind !== 'exit' || plan.seconds <= 0) return 0;
  const t = Math.min(1, Math.max(0, elapsed / plan.seconds));
  return t * t * (3 - 2 * t);
}
