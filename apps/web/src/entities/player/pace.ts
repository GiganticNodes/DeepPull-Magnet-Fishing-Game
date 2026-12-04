import type { MoveAxes } from '../../systems/input/input.ts';
import { WALK_SPEED } from './on-foot.ts';

/**
 * Walking and running on foot: the movement keys walk, and holding run (Shift, or the left stick
 * pressed in on a gamepad) while moving runs. The pace is the top ground speed the movement
 * axes scale; it eases between the walk and the run, so the animator's gait blend carries the
 * figure from the walk clip into the jog clip over a few steps. Pure math for the on foot rig;
 * presentation only: how fast someone walks never reaches the chain.
 */

/**
 * Running speed in meters per second: a steady run. The jog clip is authored at this speed over
 * a 21 frame cycle (a 2.66 m stride, 171 steps a minute: the stride and cadence measured for
 * recreational runners at this speed); the gait phase follows the ground speed, so the soles stay
 * planted. Faster than this the cadence would look hurried, because the clip cannot lengthen its
 * stride.
 */
export const RUN_SPEED = 3.8;

/**
 * How fast the pace rises from the walk to the run, in meters per second squared: about half a
 * second, two strides, from `WALK_SPEED` to `RUN_SPEED`.
 */
export const RUN_ACCELERATION = 4.5;

/**
 * How fast the pace falls from the run back to the walk once run is released, in meters per
 * second squared: a little under 0.4 seconds. Stopping altogether is the walk's deceleration.
 */
export const RUN_DECELERATION = 6;

/** Movement this small counts as standing still: run alone does nothing. */
const MOVING_EPSILON = 1e-3;

/** True when the movement axes move the player at all. */
export function isMoving(axes: MoveAxes): boolean {
  return Math.hypot(axes.x, axes.y) > MOVING_EPSILON;
}

/**
 * The pace the player heads for: the run while run is held and the player moves, otherwise the
 * walk. Holding run while standing does nothing, so a player who sets off with run held still
 * passes through the walk.
 */
export function targetPace(axes: MoveAxes, runHeld: boolean): number {
  return runHeld && isMoving(axes) ? RUN_SPEED : WALK_SPEED;
}

/**
 * The pace after `dt` seconds of easing from `current` toward the pace the input asks for, by
 * at most `RUN_ACCELERATION` (or `RUN_DECELERATION` on the way down) times `dt`. The result
 * always stays between `WALK_SPEED` and `RUN_SPEED`.
 */
export function nextPace(current: number, axes: MoveAxes, runHeld: boolean, dt: number): number {
  const from = Number.isFinite(current)
    ? Math.min(RUN_SPEED, Math.max(WALK_SPEED, current))
    : WALK_SPEED;
  const target = targetPace(axes, runHeld);
  const step = Math.max(0, dt);
  if (target > from) return Math.min(target, from + RUN_ACCELERATION * step);
  return Math.max(target, from - RUN_DECELERATION * step);
}
