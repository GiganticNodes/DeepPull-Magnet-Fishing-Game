import type { MoveAxes } from '../input/input.ts';
import {
  coastDeceleration,
  drivePull,
  drivetrainAt,
  resistance,
  reversePull,
  steerLimit,
  type Drivetrain,
} from './powertrain.ts';
import { wheelbase, type VehicleSpec } from './vehicle-specs.ts';

/**
 * How the player's input becomes engine force, brakes, and steering (pure). Throttle and
 * brake share one axis like an automatic gearbox: forward drives, back brakes while rolling
 * forward and reverses once stopped. The pull, the gears, the drag, and the ground come from
 * the drivetrain (`powertrain.ts`). Steering turns less at speed, as a driver would: never more
 * than the tires can hold in a bend.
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
export const DIRECTION_CHANGE_SPEED = 0.8;
/** A vehicle slower than this with nothing pressed is held by its brakes. */
export const HOLD_SPEED = 0.5;
const HOLD_DECELERATION = 4;
/**
 * Past this share of the top speed (a long descent), the brakes step in whatever is pressed:
 * a vehicle gains speed downhill, but never so much that a bend throws it off the road.
 */
export const OVERSPEED_SHARE = 1.2;
const OVERSPEED_DECELERATION = 3;

/** True when the axes hold any input past the dead zone. */
export function hasInput(input: MoveAxes): boolean {
  return Math.abs(input.x) > INPUT_DEADZONE || Math.abs(input.y) > INPUT_DEADZONE;
}

/** The throttle axis past the dead zone, else 0. */
export function throttleOf(input: MoveAxes): number {
  return Math.abs(input.y) > INPUT_DEADZONE ? input.y : 0;
}

function perWheel(spec: VehicleSpec, force: number): number {
  return force / (spec.axles.length * 2);
}

/** The braking impulse of each wheel for one step that gives a deceleration, m/s². */
export function brakeImpulse(spec: VehicleSpec, deceleration: number, step: number): number {
  return perWheel(spec, deceleration * spec.mass * step);
}

/**
 * What the wheels do for an input.
 *
 * @param input `x` right positive, `y` forward positive (the input core's axes).
 * @param speed Forward speed of the vehicle, m/s; negative while rolling backward.
 * @param step Length of the physics step, seconds.
 * @param drivetrain The gear, the shift, and the ground (`stepDrivetrain`); by default the gear
 *   that fits the speed on asphalt.
 */
export function driveCommand(
  spec: VehicleSpec,
  input: MoveAxes,
  speed: number,
  step: number,
  drivetrain: Drivetrain = drivetrainAt(spec, speed),
): DriveCommand {
  const throttle = throttleOf(input);
  const turn = Math.abs(input.x) > INPUT_DEADZONE ? input.x : 0;
  // The input core's right is positive; a positive steering angle turns left.
  const steering = -turn * steerLimit(spec, wheelbase(spec), speed);

  if (Math.abs(speed) > spec.topSpeed * OVERSPEED_SHARE) {
    const brake = throttle * speed < 0 ? spec.braking * Math.abs(throttle) : 0;
    const deceleration = Math.max(brake, OVERSPEED_DECELERATION);
    return { engineForce: 0, brake: brakeImpulse(spec, deceleration, step), steering };
  }
  if (throttle > 0) {
    if (speed < -DIRECTION_CHANGE_SPEED) {
      return { engineForce: 0, brake: brakeImpulse(spec, spec.braking * throttle, step), steering };
    }
    const force =
      throttle * drivePull(spec, speed, drivetrain) - resistance(spec, speed, drivetrain);
    return { engineForce: perWheel(spec, force), brake: 0, steering };
  }
  if (throttle < 0) {
    if (speed > DIRECTION_CHANGE_SPEED) {
      return {
        engineForce: 0,
        brake: brakeImpulse(spec, spec.braking * -throttle, step),
        steering,
      };
    }
    // The short reverse gear, held by the tires on the ground and faded toward its free revs;
    // the drag and the rough ground slow it.
    // Backing up a hill (nose down) is a climb for the reverse gear.
    const pull = -throttle * reversePull(spec, speed, drivetrain.traction, -drivetrain.slope);
    // Backward: the pull drives back, the drag pushes forward against it.
    const force = -pull + (speed < 0 ? resistance(spec, speed, drivetrain) : 0);
    return { engineForce: perWheel(spec, force), brake: 0, steering };
  }
  const deceleration =
    Math.abs(speed) < HOLD_SPEED ? HOLD_DECELERATION : coastDeceleration(spec, speed, drivetrain);
  return { engineForce: 0, brake: brakeImpulse(spec, deceleration, step), steering };
}

/**
 * The command with the brakes held on (Space at the wheel, `systems/input/space-key.ts`): no
 * engine force, and every wheel braking at least as hard as the full pedal (`spec.braking`),
 * whatever the movement keys ask. The steering stays the driver's.
 */
export function withBrakesHeld(
  spec: VehicleSpec,
  command: DriveCommand,
  step: number,
): DriveCommand {
  const brake = Math.max(command.brake, brakeImpulse(spec, spec.braking, step));
  return { engineForce: 0, brake, steering: command.steering };
}

/** Turns the wheels from `current` toward `target` at the vehicle's steering rate. */
export function steerToward(current: number, target: number, rate: number, step: number): number {
  const most = rate * step;
  return current + Math.max(-most, Math.min(most, target - current));
}
