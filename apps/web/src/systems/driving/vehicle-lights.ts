import type { MoveAxes } from '../input/input.ts';
import { morningFog, smoothstep } from '../time-of-day/clock.ts';
import { DIRECTION_CHANGE_SPEED, HOLD_SPEED, INPUT_DEADZONE } from './handling.ts';

/**
 * The lamps of the player's vehicle (presentation only, pure): which of them are on, and how far
 * each has come on, with the warm up and fade of a filament bulb. Head and tail lamps follow the
 * real dark of the sky (dusk to dawn, `ambientDarkness`), heavy rain, and dense fog (the morning
 * mist under a low cloud deck, never the light haze of a clear morning); their beam on the road
 * grows with the dark (`beamShare`), so no real light is thrown by day. Brake lamps follow the
 * brake pedal of `handling.ts` (the opposite key while rolling) and a vehicle held at a standstill
 * with the driver's foot on the brake; reverse lamps follow the reverse gear, at every hour. Nobody
 * at the wheel, or the engine off (the tow), means every lamp dark. Nothing here touches the
 * chain.
 */

/** The weather and the hour, as far as the lamps care. */
export interface LightConditions {
  /** 0 by day to 1 from dusk to dawn: the darkness of the sky (`ambientDarkness`). */
  readonly dark: number;
  /** How hard the rain falls, 0 to 1 (`SkyLook.rainStrength`). */
  readonly rain: number;
  /** How dense the fog is, 0 to 1 (`denseFog`). */
  readonly fog: number;
}

/** The part of the sky the lamps read: `SkyLook` (`SKY` of `scenes/sky/sky-state.ts`). */
export interface LampSky {
  readonly hour: number;
  readonly sunElevation: number;
  readonly overcast: number;
  readonly rainStrength: number;
}

/**
 * Sun elevations, in degrees, over which a clear sky goes from dark enough for headlamps to full
 * daylight. A full overcast lifts the daylight end by `OVERCAST_DUSK_DEGREES`: dusk comes early
 * under thick cloud. Under a clear sky the headlamps come on with the sun about 1 degree up
 * (about 19:55) and go off with it about 2 degrees up in the morning (about 05:40).
 */
export const DARK_ELEVATION = -4;
export const LIGHT_ELEVATION = 6;
export const OVERCAST_DUSK_DEGREES = 5;

/** How dark the sky is for the lamps, 0 by day to 1 at night, from the sun and the clouds. */
export function ambientDarkness(elevation: number, overcast: number): number {
  if (!Number.isFinite(elevation)) return 0;
  const cloud = Math.min(1, Math.max(0, Number.isFinite(overcast) ? overcast : 0));
  return 1 - smoothstep(DARK_ELEVATION, LIGHT_ELEVATION + OVERCAST_DUSK_DEGREES * cloud, elevation);
}

/**
 * How dense the fog is for the lamps, 0 to 1: the morning mist (`morningFog`) under a low cloud
 * deck. On a clear morning the mist is a light haze in bright sun, and nobody drives with the
 * headlamps on in it.
 */
export function denseFog(hour: number, overcast: number): number {
  const cloud = Math.min(1, Math.max(0, Number.isFinite(overcast) ? overcast : 0));
  return morningFog(hour) * cloud;
}

/** Writes the lamp conditions of a sky into `out` and returns it. */
export function lightConditionsInto(
  sky: LampSky,
  out: { dark: number; rain: number; fog: number },
): LightConditions {
  out.dark = ambientDarkness(sky.sunElevation, sky.overcast);
  out.rain = Math.min(1, Math.max(0, sky.rainStrength));
  out.fog = denseFog(sky.hour, sky.overcast);
  return out;
}

/** The darkness from which a headlamp beam starts to show on the road, and is full at 1. */
export const BEAM_DARK_START = 0.3;

/**
 * How strong a lit headlamp's beam on the road is for a darkness of 0 to 1: none by day (no real
 * light, no road pool), faint where the headlamps come on at dusk, full at night.
 */
export function beamShare(dark: number): number {
  if (!Number.isFinite(dark)) return 0;
  return smoothstep(BEAM_DARK_START, 1, dark);
}

/** What the vehicle does this frame. */
export interface LightInput {
  /** True while the engine runs: the player is seated, getting in or out is over, no tow. */
  readonly engine: boolean;
  /**
   * The player's movement axes while they drive it by hand; undefined while it drives itself
   * ("Drive for me"), so the lamps read no pedals then.
   */
  readonly pedals: MoveAxes | undefined;
  /** Forward speed, m/s; negative while rolling backward. */
  readonly speed: number;
  /** True while the driver holds the brakes on with Space (`withBrakesHeld`). */
  readonly brakesHeld?: boolean;
  /**
   * The gear and the brake pedal as the vehicle's own step set them (`drive-intent.ts`): when
   * given, the lamps follow them instead of reading the keys and the speed.
   */
  readonly gear?: Gear | undefined;
  readonly braking?: boolean | undefined;
}

/** The gear of the automatic gearbox: back engages reverse once (nearly) stopped. */
export type Gear = 'drive' | 'reverse';

/** How far each lamp is on, 0 to 1. */
export interface LampLevels {
  /** Headlamps, and the dim tail lamps that come on with them. */
  head: number;
  /** Brake lamps: the tail lenses at full strength. */
  brake: number;
  /** Reverse lamps. */
  reverse: number;
}

/** What the lamps remember between frames. */
export interface VehicleLightState {
  gear: Gear;
  /** True while the conditions want the headlamps (with hysteresis). */
  headWanted: boolean;
  readonly levels: LampLevels;
}

export function createVehicleLightState(): VehicleLightState {
  return { gear: 'drive', headWanted: false, levels: { head: 0, brake: 0, reverse: 0 } };
}

/** Rain from this strength on switches the headlamps on: a heavy rain, not a drizzle or a shower. */
export const HEADLAMP_RAIN = 0.8;
/** Dense fog from this thickness on switches the headlamps on. */
export const HEADLAMP_FOG = 0.5;
/** The headlamps come on above this demand and go off below the lower one, so they never flicker. */
export const HEADLAMPS_ON = 0.5;
export const HEADLAMPS_OFF = 0.3;

/**
 * How much the conditions call for headlamps, 0 to 1: the dark, heavy rain, or thick fog,
 * whichever calls loudest. A drizzle or a light shower alone does not.
 */
export function headlampDemand(conditions: LightConditions): number {
  const rain = smoothstep(HEADLAMP_RAIN - 0.15, HEADLAMP_RAIN, conditions.rain);
  const fog = smoothstep(HEADLAMP_FOG - 0.15, HEADLAMP_FOG, conditions.fog);
  return Math.max(Math.min(1, Math.max(0, conditions.dark)), rain, fog);
}

/**
 * Whether the headlamps are wanted now, given whether they were: on at 0.5, off at 0.3, both
 * moved by `offset` (a traffic car's own switching moment, `systems/traffic/car-lamps.ts`).
 */
export function headlampsWanted(was: boolean, demand: number, offset = 0): boolean {
  return was ? demand >= HEADLAMPS_OFF + offset : demand >= HEADLAMPS_ON + offset;
}

/** A movement axis past the dead zone, else 0. */
function axis(value: number): number {
  return Math.abs(value) > INPUT_DEADZONE ? value : 0;
}

/**
 * The gear after this frame: back while (nearly) stopped engages reverse, forward while not
 * rolling backward engages drive (`driveCommand`'s rule); otherwise the gear holds.
 */
export function nextGear(gear: Gear, pedals: MoveAxes | undefined, speed: number): Gear {
  if (pedals === undefined) return 'drive';
  const throttle = axis(pedals.y);
  if (throttle < 0 && speed <= DIRECTION_CHANGE_SPEED) return 'reverse';
  if (throttle > 0 && speed >= -DIRECTION_CHANGE_SPEED) return 'drive';
  return gear;
}

/**
 * True while the driver brakes: the opposite key while rolling (S rolling forward, W rolling
 * backward), as `driveCommand` brakes, or nothing pressed with the vehicle held at a standstill.
 */
export function braking(pedals: MoveAxes | undefined, speed: number): boolean {
  if (pedals === undefined) return false;
  const throttle = axis(pedals.y);
  if (throttle < 0 && speed > DIRECTION_CHANGE_SPEED) return true;
  if (throttle > 0 && speed < -DIRECTION_CHANGE_SPEED) return true;
  return throttle === 0 && Math.abs(speed) < HOLD_SPEED;
}

/** Seconds a filament lamp takes to come fully on, and to fade out. */
export const LAMP_ON_SECONDS = { head: 0.25, brake: 0.06, reverse: 0.08 } as const;
export const LAMP_OFF_SECONDS = { head: 0.4, brake: 0.14, reverse: 0.16 } as const;

/** Moves a lamp level toward its target in a straight ramp: `on` seconds up, `off` down. */
export function rampLevel(
  level: number,
  target: number,
  delta: number,
  on: number,
  off: number,
): number {
  if (target > level) return Math.min(target, level + delta / on);
  return Math.max(target, level - delta / off);
}

/** Steps the lamps by one frame of `delta` seconds; returns the levels (part of `state`). */
export function stepVehicleLights(
  state: VehicleLightState,
  input: LightInput,
  conditions: LightConditions,
  delta: number,
): LampLevels {
  const step = Math.max(0, delta);
  state.headWanted = headlampsWanted(state.headWanted, headlampDemand(conditions));
  state.gear = !input.engine
    ? 'drive'
    : (input.gear ?? nextGear(state.gear, input.pedals, input.speed));
  const head = input.engine && state.headWanted ? 1 : 0;
  const brake =
    input.engine &&
    (input.brakesHeld === true || (input.braking ?? braking(input.pedals, input.speed)))
      ? 1
      : 0;
  const reverse = input.engine && state.gear === 'reverse' ? 1 : 0;
  const { levels } = state;
  levels.head = rampLevel(levels.head, head, step, LAMP_ON_SECONDS.head, LAMP_OFF_SECONDS.head);
  levels.brake = rampLevel(
    levels.brake,
    brake,
    step,
    LAMP_ON_SECONDS.brake,
    LAMP_OFF_SECONDS.brake,
  );
  levels.reverse = rampLevel(
    levels.reverse,
    reverse,
    step,
    LAMP_ON_SECONDS.reverse,
    LAMP_OFF_SECONDS.reverse,
  );
  return levels;
}

/** How bright the lens of each lamp glows, in emissive intensity. */
export interface LensGlow {
  readonly head: number;
  readonly tail: number;
  readonly reverse: number;
}

/** Emissive strength of a lit headlamp lens, a lit tail lens, a brake lens, a reverse lens. */
export const HEAD_LENS = 4;
export const TAIL_LENS = 0.7;
export const BRAKE_LENS = 2.6;
export const REVERSE_LENS = 3.5;

/**
 * The glow of each lens for the levels: the tail lens glows dim with the headlamps and bright
 * when braking (one red lens is tail and brake lamp), never less than either.
 */
export function lensGlow(levels: Readonly<LampLevels>): LensGlow {
  return {
    head: HEAD_LENS * levels.head,
    tail: Math.max(TAIL_LENS * levels.head, BRAKE_LENS * levels.brake),
    reverse: REVERSE_LENS * levels.reverse,
  };
}

/** One lens of a pair: the middle of its glass and its half size, in the model's frame. */
export interface Lens {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly halfWidth: number;
  readonly halfHeight: number;
}

/**
 * The two lenses of a lamp node (left and right of the model's middle) from its vertex positions
 * (x, y, z triples in the model's frame, +Z forward): the middle of each side's box, at its
 * face toward `facing` (+1 front, -1 back). A side without vertices is left out.
 */
export function lensPair(positions: ArrayLike<number>, facing: 1 | -1): Lens[] {
  const boxes = [
    { minX: Infinity, maxX: -Infinity, minY: Infinity, maxY: -Infinity, z: -Infinity * facing },
    { minX: Infinity, maxX: -Infinity, minY: Infinity, maxY: -Infinity, z: -Infinity * facing },
  ];
  for (let at = 0; at + 2 < positions.length; at += 3) {
    const x = positions[at] ?? 0;
    const y = positions[at + 1] ?? 0;
    const z = positions[at + 2] ?? 0;
    const box = boxes[x >= 0 ? 0 : 1];
    if (box === undefined) continue;
    box.minX = Math.min(box.minX, x);
    box.maxX = Math.max(box.maxX, x);
    box.minY = Math.min(box.minY, y);
    box.maxY = Math.max(box.maxY, y);
    box.z = facing > 0 ? Math.max(box.z, z) : Math.min(box.z, z);
  }
  return boxes
    .filter((box) => box.maxX >= box.minX)
    .map((box) => ({
      x: (box.minX + box.maxX) / 2,
      y: (box.minY + box.maxY) / 2,
      z: box.z,
      halfWidth: (box.maxX - box.minX) / 2,
      halfHeight: (box.maxY - box.minY) / 2,
    }));
}
