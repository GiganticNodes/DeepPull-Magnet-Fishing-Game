import {
  LAMP_OFF_SECONDS,
  LAMP_ON_SECONDS,
  beamShare,
  headlampsWanted,
  rampLevel,
} from '../driving/vehicle-lights.ts';

/**
 * The headlamps of the ambient cars (presentation only, pure): every car follows the player
 * vehicle's rule (`systems/driving/vehicle-lights.ts`: the real dark, heavy rain, dense fog, with
 * hysteresis), each with its own small offset on the switching points, so a street of cars comes
 * on over several seconds at dusk instead of all at once. How bright the shared glows are comes
 * from the darkness: the pool of light on the road fades in with it and is gone by day, and the
 * lenses of a car lit in daytime rain glow dimly. Brake lamps never depend on any of this.
 */

/** What one car's headlamps remember between frames. */
export interface CarLampState {
  /** True while this car wants its headlamps on (with hysteresis). */
  wanted: boolean;
  /** How far the headlamps are on, 0 to 1. */
  level: number;
}

export function createCarLampState(): CarLampState {
  return { wanted: false, level: 0 };
}

/** The widest shift of a car's switching points from the rule's, in demand units. */
export const CAR_LAMP_SPREAD = 0.15;

/** The golden ratio's fraction: consecutive cars get offsets spread evenly over the range. */
const GOLDEN = 0.618_033_988_749_895;

/**
 * The offset of the switching points of car `index`, from -`CAR_LAMP_SPREAD` to
 * +`CAR_LAMP_SPREAD`: fixed per car, and spread evenly over the cars of a street.
 */
export function carLampOffset(index: number): number {
  const fraction = (((index * GOLDEN + 0.5) % 1) + 1) % 1;
  return (fraction * 2 - 1) * CAR_LAMP_SPREAD;
}

/**
 * Steps one car's headlamps by `delta` seconds for the `demand` of the conditions
 * (`headlampDemand`) and the car's `offset`; returns the level (also in `state`).
 */
export function stepCarLamps(
  state: CarLampState,
  demand: number,
  offset: number,
  delta: number,
): number {
  state.wanted = headlampsWanted(state.wanted, demand, offset);
  state.level = rampLevel(
    state.level,
    state.wanted ? 1 : 0,
    Math.max(0, delta),
    LAMP_ON_SECONDS.head,
    LAMP_OFF_SECONDS.head,
  );
  return state.level;
}

/**
 * Sets a car that comes out on a lane straight to the lamps the `demand` asks of it, without a
 * ramp: a car that last drove at night and comes back by day has its lamps off at once.
 */
export function settleCarLamps(state: CarLampState, demand: number, offset: number): void {
  state.wanted = headlampsWanted(false, demand, offset);
  state.level = state.wanted ? 1 : 0;
}

/** Glow of a headlamp, a tail lamp, and the road pool at full night; a brake lamp by day. */
export const HEAD_GLOW = 1.6;
export const TAIL_GLOW = 1.2;
export const POOL_GLOW = 0.32;
export const BRAKE_DAY_GLOW = 0.9;
/** Share of the headlamp glow left in daylight (a car lit in daytime rain): a lit lens, no glare. */
export const HEAD_DAY_SHARE = 0.3;

/** How bright the lamps of every car glow, in emissive intensity. */
export interface CarLampGlow {
  head: number;
  tail: number;
  pool: number;
}

/**
 * The glow of the shared lamp materials for a darkness of 0 (day) to 1 (night), written into
 * `out`: headlamps between a dim daytime lens and full night, tail lamps never under a brake
 * lamp's daytime glow, and the road pool only as the dark comes on (`beamShare`), none by day.
 */
export function carLampGlow(dark: number, out: CarLampGlow): CarLampGlow {
  const night = Math.min(1, Math.max(0, Number.isFinite(dark) ? dark : 0));
  out.head = HEAD_GLOW * (HEAD_DAY_SHARE + (1 - HEAD_DAY_SHARE) * night);
  out.tail = Math.max(TAIL_GLOW * night, BRAKE_DAY_GLOW);
  out.pool = POOL_GLOW * beamShare(night);
  return out;
}
