import type { MoveAxes } from '../input/input.ts';
import type { VehicleSpec } from './vehicle-specs.ts';

/**
 * How the player's input becomes engine force, brakes, and steering (pure). Throttle and
 * brake share one axis like an automatic gearbox: forward drives, back brakes while rolling
 * forward and reverses once stopped. Steering turns less at speed, as a driver would.
 */

/** What the wheels do during one physics step. */
export interface DriveCommand {
  /** Force of each wheel, newtons. Negative drives backward. */
  readonly engineForce: number;
  /** Braking impulse of each wheel for one step. */
  readonly brake: number;
  /** The angle the first axle turns toward, radians. Positive turns left. */
  readonly steering: number;
}

/** Inputs smaller than this count as none: a resting stick drifts a little. */
export const INPUT_DEADZONE = 0.08;
/** Below this speed the vehicle counts as stopped: back reverses, forward drives on. */
const DIRECTION_CHANGE_SPEED = 0.8;
/** Engine braking and rolling resistance when nothing is pressed, m/s². */
const COAST_DECELERATION = 0.9;
/** A vehicle slower than this with nothing pressed is held by its brakes. */
const HOLD_SPEED = 0.5;
const HOLD_DECELERATION = 4;
/** Reverse has a shorter gear: less force than forward. */
const REVERSE_FORCE_SHARE = 0.6;
/** Share of the steering angle left at top speed. */
const STEER_AT_TOP_SPEED = 0.4;
/** Above this share of the top speed (downhill), the brakes hold the speed. */
const OVERSPEED_SHARE = 1.04;
const OVERSPEED_DECELERATION = 2;

/** True when the axes hold any input past the dead zone. */
export function hasInput(input: MoveAxes): boolean {
  return Math.abs(input.x) > INPUT_DEADZONE || Math.abs(input.y) > INPUT_DEADZONE;
}

function brakeImpulse(spec: VehicleSpec, deceleration: number, step: number): number {
  return (deceleration * spec.mass * step) / (spec.axles.length * 2);
}

/** Engine force of each wheel that tapers to zero at `limit`. */
function engineForce(spec: VehicleSpec, throttle: number, speed: number, limit: number): number {
  const taper = Math.max(0, 1 - Math.abs(speed) / limit);
  return (throttle * spec.mass * spec.acceleration * taper) / (spec.axles.length * 2);
}

/**
 * What the wheels do for an input.
 *
 * @param input `x` right positive, `y` forward positive (the input core's axes).
 * @param speed Forward speed of the vehicle, m/s; negative while rolling backward.
 * @param step Length of the physics step, seconds.
 */
export function driveCommand(
  spec: VehicleSpec,
  input: MoveAxes,
  speed: number,
  step: number,
): DriveCommand {
  const throttle = Math.abs(input.y) > INPUT_DEADZONE ? input.y : 0;
  const turn = Math.abs(input.x) > INPUT_DEADZONE ? input.x : 0;
  const fade = 1 - (1 - STEER_AT_TOP_SPEED) * Math.min(1, Math.abs(speed) / spec.topSpeed);
  // The input core's right is positive; a positive steering angle turns left.
  const steering = -turn * spec.maxSteer * fade;

  if (throttle > 0) {
    if (speed < -DIRECTION_CHANGE_SPEED) {
      return { engineForce: 0, brake: brakeImpulse(spec, spec.braking * throttle, step), steering };
    }
    if (speed > spec.topSpeed * OVERSPEED_SHARE) {
      return { engineForce: 0, brake: brakeImpulse(spec, OVERSPEED_DECELERATION, step), steering };
    }
    return { engineForce: engineForce(spec, throttle, speed, spec.topSpeed), brake: 0, steering };
  }
  if (throttle < 0) {
    if (speed > DIRECTION_CHANGE_SPEED) {
      return {
        engineForce: 0,
        brake: brakeImpulse(spec, spec.braking * -throttle, step),
        steering,
      };
    }
    const force = engineForce(spec, throttle, speed, spec.reverseSpeed) * REVERSE_FORCE_SHARE;
    return { engineForce: force, brake: 0, steering };
  }
  const deceleration = Math.abs(speed) < HOLD_SPEED ? HOLD_DECELERATION : COAST_DECELERATION;
  return { engineForce: 0, brake: brakeImpulse(spec, deceleration, step), steering };
}

/** Turns the wheels from `current` toward `target` at the vehicle's steering rate. */
export function steerToward(current: number, target: number, rate: number, step: number): number {
  const most = rate * step;
  return current + Math.max(-most, Math.min(most, target - current));
}
