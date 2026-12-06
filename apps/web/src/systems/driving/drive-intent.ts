import type { MoveAxes } from '../input/input.ts';
import { smoothstep } from '../time-of-day/clock.ts';
import {
  DIRECTION_CHANGE_SPEED,
  HOLD_SPEED,
  brakeImpulse,
  driveCommand,
  throttleOf,
  type DriveCommand,
} from './handling.ts';
import { SURFACE_GRIP, resistance, type Drivetrain } from './powertrain.ts';
import type { Gear } from './vehicle-lights.ts';
import type { VehicleSpec } from './vehicle-specs.ts';

/**
 * What the driver's foot does with one throttle axis (presentation physics, pure), the way an
 * automatic gearbox reads two pedals: the key opposite to the way the vehicle rolls presses the
 * brake, and only once the vehicle stands still for a moment with that key still held does the
 * gearbox change direction (forward to reverse, or back), and the new gear takes up its pull
 * over a short take-up, as a torque converter does. So S at speed brakes, stops, waits, then
 * reverses; W while reversing does the same the other way. Nothing flips in one step.
 *
 * The brake pressure builds over a fraction of a second (a key is all or nothing; a foot is
 * not), and the deceleration it asks for is the vehicle's full brake (`spec.braking`, set by its
 * mass and brakes) times the grip of the ground under the tires against asphalt's (the
 * drivetrain's eased `traction`: gravel and grass let the tires slide sooner), a little less at
 * high speed (tires grip less and the brakes heat), plus the drag, rolling resistance, and rough
 * ground of the moment (`resistance`).
 * Rapier's ray cast vehicle (ADR 0006) applies the brake at each wheel's contact patch, below
 * the center of mass, so the nose dips and the weight shifts forward on its own.
 *
 * Nothing here touches the chain: driving is off chain (CLAUDE.md section 9).
 */

/** Below this speed the vehicle counts as standing still, m/s (about 1 km/h). */
export const STOP_SPEED = 0.3;
/** Seconds the vehicle must stand still before the gearbox changes direction. */
export const SHIFT_HOLD_SECONDS = 0.35;
/** Seconds the new gear takes to take up its full pull after a change of direction. */
export const ENGAGE_SECONDS = 0.45;
/** Brake pressure the first press brings at once: the pads touch before the pressure builds. */
export const BRAKE_BITE = 0.3;
/** Seconds the brake pressure takes to build from nothing to the full pedal. */
export const BRAKE_RISE_SECONDS = 0.35;
/** Seconds the brake pressure takes to fall from the full pedal to nothing. */
export const BRAKE_RELEASE_SECONDS = 0.12;
/** At this speed and above the brakes hold `1 - BRAKE_SPEED_FADE` of their grip, m/s. */
const BRAKE_FADE_SPEED = 40;
const BRAKE_SPEED_FADE = 0.08;
/** The axes `intentCommand` hands to `driveCommand`. */
const AXES = { x: 0, y: 0 };

/** What the pedals do this step. */
export type PedalMode = 'drive' | 'brake' | 'coast';

/** What the driver's foot and the gearbox remember between physics steps. */
export interface DriveIntent {
  /** The direction the gearbox drives in. */
  gear: Gear;
  /** Brake pressure, 0 to 1. */
  pressure: number;
  /** Seconds the vehicle has stood still (slower than `STOP_SPEED`). */
  still: number;
  /** Take-up of the gear's pull since the last change of direction, 0 to 1. */
  engage: number;
  /** What the pedals do this step. */
  mode: PedalMode;
  /** True while the brake lamps should light: the brake pressed, or held at a standstill. */
  braking: boolean;
}

export function createDriveIntent(): DriveIntent {
  return {
    gear: 'drive',
    pressure: 0,
    still: 0,
    engage: 1,
    mode: 'coast',
    braking: false,
  };
}

/** Forward gear, no pressure, full take-up: a driver who just sat down. */
export function resetDriveIntent(intent: DriveIntent): void {
  Object.assign(intent, createDriveIntent());
}

function direction(gear: Gear): 1 | -1 {
  return gear === 'drive' ? 1 : -1;
}

/** Moves the brake pressure toward `target`: the bite at once, then the build, or the release. */
function pressureToward(pressure: number, target: number, step: number): number {
  if (target > pressure) {
    const bitten = pressure < BRAKE_BITE ? Math.min(target, BRAKE_BITE) : pressure;
    return Math.min(target, bitten + step / BRAKE_RISE_SECONDS);
  }
  return Math.max(target, pressure - step / BRAKE_RELEASE_SECONDS);
}

/**
 * One physics step of the foot and the gearbox.
 *
 * @param throttle The throttle axis past the dead zone (`throttleOf`), forward positive.
 * @param speed Forward speed, m/s; negative while rolling backward.
 * @param step Length of the physics step, seconds.
 */
export function stepDriveIntent(
  intent: DriveIntent,
  throttle: number,
  speed: number,
  step: number,
): DriveIntent {
  const dt = Math.max(0, step);
  intent.still = Math.abs(speed) < STOP_SPEED ? intent.still + dt : 0;
  intent.engage = Math.min(1, intent.engage + dt / ENGAGE_SECONDS);

  const ask = Math.sign(throttle);
  let along = speed * direction(intent.gear);
  // The opposite key with the vehicle standing long enough: the gearbox changes direction.
  if (ask !== 0 && ask !== direction(intent.gear) && intent.still >= SHIFT_HOLD_SECONDS) {
    intent.gear = intent.gear === 'drive' ? 'reverse' : 'drive';
    intent.engage = 0;
    along = speed * direction(intent.gear);
  }

  let target = 0;
  if (ask === 0) {
    intent.mode = 'coast';
  } else if (ask === direction(intent.gear)) {
    // The key of the gear: drive, unless the vehicle rolls the other way (down a slope).
    intent.mode = along < -DIRECTION_CHANGE_SPEED ? 'brake' : 'drive';
    if (intent.mode === 'brake') target = Math.abs(throttle);
  } else {
    // The opposite key: brake to a stop, and hold the stop until the gearbox has changed.
    intent.mode = 'brake';
    target = Math.abs(throttle);
  }
  intent.pressure = pressureToward(intent.pressure, target, dt);
  intent.braking =
    (intent.mode === 'brake' && intent.pressure > 0) ||
    (intent.mode === 'coast' && Math.abs(speed) < HOLD_SPEED);
  return intent;
}

/** The ground's brake grip against asphalt's, 0 to 1: the drivetrain's eased `traction`. */
export function brakeGrip(drivetrain: Pick<Drivetrain, 'traction'>): number {
  return Math.min(1, Math.max(0, drivetrain.traction / SURFACE_GRIP.asphalt.traction));
}

/**
 * The deceleration the brakes give now, m/s²: the pressure times the vehicle's full brake,
 * the ground's grip, and the fade at speed, plus the drag, the tires, and the rough ground.
 */
export function brakeDeceleration(
  spec: VehicleSpec,
  pressure: number,
  speed: number,
  drivetrain: Drivetrain,
): number {
  const fade = 1 - BRAKE_SPEED_FADE * Math.min(1, Math.abs(speed) / BRAKE_FADE_SPEED);
  return (
    pressure * spec.braking * brakeGrip(drivetrain) * fade +
    resistance(spec, speed, drivetrain) / spec.mass
  );
}

/**
 * What the wheels do for the pedals of this step (`stepDriveIntent` first): the gear's pull
 * taken up after a change of direction, the brakes with their pressure and grip, or the coast
 * of `driveCommand` (engine braking, and the brakes holding a crawl still).
 */
export function intentCommand(
  spec: VehicleSpec,
  intent: DriveIntent,
  input: MoveAxes,
  speed: number,
  step: number,
  drivetrain: Drivetrain,
): DriveCommand {
  // The physics step allocates nothing: the axes handed on are one scratch value.
  AXES.x = input.x;
  AXES.y = 0;
  if (intent.mode === 'drive') {
    AXES.y = direction(intent.gear) * Math.abs(throttleOf(input)) * smoothstep(0, 1, intent.engage);
    return driveCommand(spec, AXES, speed, step, drivetrain);
  }
  const coast = driveCommand(spec, AXES, speed, step, drivetrain);
  if (intent.mode === 'coast') return coast;
  const brake = brakeImpulse(
    spec,
    brakeDeceleration(spec, intent.pressure, speed, drivetrain),
    step,
  );
  return { engineForce: 0, brake, steering: coast.steering };
}
