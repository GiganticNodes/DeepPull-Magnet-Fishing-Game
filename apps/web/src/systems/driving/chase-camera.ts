import type { VehicleShape } from './vehicle-specs.ts';

/**
 * The chase camera behind a vehicle (presentation constants, pure). It sits behind and above
 * the vehicle, looks a little ahead of it, and turns with it after a short delay so that a
 * bend reads as a bend. With reduced motion it keeps its place behind the vehicle without
 * lagging and never widens its view.
 */

/** Where the camera sits relative to the vehicle it follows, in meters. */
export interface ChaseRig {
  /** Behind the middle of the vehicle. */
  readonly back: number;
  /** Above the ground under the vehicle. */
  readonly up: number;
  /** Height of the point the camera looks at. */
  readonly lookUp: number;
  /** How far ahead of the vehicle that point lies. */
  readonly lookAhead: number;
}

/** Field of view at rest, in degrees. */
export const CHASE_FOV = 55;
/** Field of view at top speed: a slightly wider view sells the speed. Not with reduced motion. */
export const CHASE_FOV_AT_SPEED = 62;
/** How fast the camera glides to its place behind the vehicle; higher is snappier. */
export const CHASE_POSITION_DAMPING = 5;
/**
 * The eased camera trails its place by about `speed / damping`: past this lag, meters, it
 * stiffens, so that it keeps up at the top speed instead of falling far behind.
 */
export const CHASE_MAX_LAG_METERS = 2.5;
/** How much farther back and higher the camera sits at the top speed, meters. */
export const CHASE_PULL_BACK_METERS = 1.8;
export const CHASE_PULL_UP_SHARE = 0.25;
/** How fast the camera turns after the vehicle. */
export const CHASE_HEADING_DAMPING = 3;
/** The camera never goes lower than this above the ground under it. */
export const CHASE_MIN_CLEARANCE = 1.5;

/** The camera rig of a vehicle: farther back and higher for a longer, taller vehicle. */
export function chaseRigOf(shape: VehicleShape): ChaseRig {
  return {
    back: shape.length * 0.5 + 6.5,
    up: shape.height + 2.4,
    lookUp: shape.height * 0.7,
    lookAhead: 4,
  };
}

/** The shortest signed turn from one heading to another, in (-PI, PI]. */
export function angleBetween(from: number, to: number): number {
  return Math.atan2(Math.sin(to - from), Math.cos(to - from));
}

/** Turns `current` toward `target` the short way, frame rate independent (like `MathUtils.damp`). */
export function dampAngle(current: number, target: number, lambda: number, delta: number): number {
  return current + angleBetween(current, target) * (1 - Math.exp(-lambda * delta));
}

/** Share of the top speed, 0 to 1, eased so that town speeds barely change the view. */
function speedShare(speed: number, topSpeed: number): number {
  if (topSpeed <= 0) return 0;
  const share = Math.min(1, Math.abs(speed) / topSpeed);
  return share * share * (3 - 2 * share);
}

/** The field of view at a speed. */
export function chaseFov(speed: number, topSpeed: number, reducedMotion: boolean): number {
  if (reducedMotion || topSpeed <= 0) return CHASE_FOV;
  return CHASE_FOV + (CHASE_FOV_AT_SPEED - CHASE_FOV) * speedShare(speed, topSpeed);
}

/** How fast the camera glides at a speed: `CHASE_POSITION_DAMPING`, stiffer when fast. */
export function chaseDamping(speed: number): number {
  return Math.max(CHASE_POSITION_DAMPING, Math.abs(speed) / CHASE_MAX_LAG_METERS);
}

/**
 * How much farther back the camera sits at a speed, meters (and `CHASE_PULL_UP_SHARE` of it
 * higher): the road ahead opens up as the vehicle gathers speed. Never with reduced motion.
 */
export function chasePullBack(speed: number, topSpeed: number, reducedMotion: boolean): number {
  if (reducedMotion) return 0;
  return CHASE_PULL_BACK_METERS * speedShare(speed, topSpeed);
}
