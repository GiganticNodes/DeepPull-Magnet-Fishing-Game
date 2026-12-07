import type { VehicleSpec } from './vehicle-specs.ts';
import { hubDepth } from './water-drag.ts';

/**
 * How much water the player's vehicle throws while it wades (bug 151): the rates of the bow
 * spray, the rings on the surface, and the splash where it drives in, which
 * `entities/vehicles/WadeEffects.tsx` draws. Pure; presentation only.
 */

/** Slower than this (m/s) the bow throws no spray. */
export const SPRAY_MIN_SPEED = 0.6;
/** Drops a second per meter a second of speed, with the water at the hubs. */
const SPRAY_PER_SPEED = 45;
/** The most drops a second the bow throws. */
export const SPRAY_MAX_RATE = 220;
/** Slower than this (m/s) the vehicle stands: its rings come slowly, from the idling engine. */
const WAKE_MOVING_SPEED = 0.3;
const WAKE_STILL_SECONDS = 1.5;
/** The shortest time between two rings, seconds. */
const WAKE_FASTEST_SECONDS = 0.22;
/** Driving in slower than this (m/s) throws no splash. */
export const SPLASH_MIN_SPEED = 1.5;

/** Drops a second the bow throws at `speed` m/s in water `depth` meters deep. */
export function bowSprayRate(spec: VehicleSpec, depth: number, speed: number): number {
  const pace = Math.abs(speed);
  if (!(depth > 0) || pace < SPRAY_MIN_SPEED) return 0;
  const wetted = Math.min(1.5, depth / hubDepth(spec));
  return Math.min(SPRAY_MAX_RATE, SPRAY_PER_SPEED * pace * wetted);
}

/** Seconds between the rings spreading from the body at `speed` m/s. */
export function wakeRingInterval(speed: number): number {
  const pace = Math.abs(speed);
  if (pace < WAKE_MOVING_SPEED) return WAKE_STILL_SECONDS;
  return Math.max(WAKE_FASTEST_SECONDS, 1.1 / (1 + pace));
}

/** The scale of the splash driving in at `speed` m/s; 0 for none. */
export function entrySplashSize(spec: VehicleSpec, depth: number, speed: number): number {
  const pace = Math.abs(speed);
  if (!(depth > 0) || pace < SPLASH_MIN_SPEED) return 0;
  return (0.6 + Math.min(1.2, pace / 6)) * (spec.width / 1.7);
}
