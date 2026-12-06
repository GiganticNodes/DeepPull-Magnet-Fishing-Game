import { valueNoise } from '../terrain/noise.ts';

/**
 * The breeze a driven vehicle meets (presentation physics, pure): a light wind whose direction
 * drifts over minutes and whose strength gusts over seconds and from place to place. Only its
 * share along the vehicle's nose matters to the drag (`resistance` of `powertrain.ts`), so a
 * vehicle at its top speed on a level road settles a little lower into a headwind and a little
 * higher with the wind behind, and the needle breathes with the gusts instead of standing still.
 * Nothing here touches the chain or the weather schedule: driving is off chain (CLAUDE.md
 * section 9).
 */

/** The steady part of the wind, m/s (a gentle breeze). */
export const WIND_BASE = 2;
/** The most a gust adds to it, m/s. */
export const WIND_GUST = 4;
/** Seconds over which the wind's direction turns by about one noise cell (roughly half a turn). */
const DIRECTION_SECONDS = 420;
/** Seconds between gusts, and meters over which a gust changes from place to place. */
const GUST_SECONDS = 5;
const GUST_METERS = 90;
/** The slower swell of the wind under the gusts: seconds, meters, and its share of a gust. */
const SWELL_SECONDS = 23;
const SWELL_METERS = 400;
const SWELL_SHARE = 0.4;
/** How far a gust veers from the wind's direction, radians either way (about 35 degrees). */
const VEER = 0.6;
/** Seconds over which a gust's veer swings from one side to the other. */
const VEER_SECONDS = 7;
/** Noise seeds of the direction, the gusts, and their veer (any fixed numbers). */
const DIRECTION_SEED = 7_401;
const GUST_SEED = 7_403;
const VEER_SEED = 7_405;
const SWELL_SEED = 7_407;

/** The wind's strength at a place and moment, m/s, from `WIND_BASE` to `WIND_BASE + WIND_GUST`. */
export function windSpeedAt(x: number, z: number, seconds: number): number {
  const gust = valueNoise(seconds / GUST_SECONDS + x / GUST_METERS, z / GUST_METERS, GUST_SEED);
  const swell = valueNoise(
    seconds / SWELL_SECONDS + x / SWELL_METERS,
    z / SWELL_METERS,
    SWELL_SEED,
  );
  return WIND_BASE + WIND_GUST * ((1 - SWELL_SHARE) * gust + SWELL_SHARE * swell);
}

/**
 * The direction the wind blows toward at a moment, as a heading (radians): a slow drift, and each
 * gust veering a little to one side or the other, so even a crosswind brushes the nose.
 */
export function windHeadingAt(seconds: number): number {
  const drift = 4 * Math.PI * valueNoise(seconds / DIRECTION_SECONDS, 0.5, DIRECTION_SEED);
  const veer = VEER * (2 * valueNoise(seconds / VEER_SECONDS, 0.5, VEER_SEED) - 1);
  return drift + veer;
}

/**
 * The wind against a vehicle's nose, m/s: positive into its face, negative from behind.
 *
 * @param heading The vehicle's heading (its nose points along `forwardOf(heading)`).
 * @param seconds A steady clock, seconds.
 */
export function headwindAt(x: number, z: number, heading: number, seconds: number): number {
  return -windSpeedAt(x, z, seconds) * Math.cos(windHeadingAt(seconds) - heading);
}
