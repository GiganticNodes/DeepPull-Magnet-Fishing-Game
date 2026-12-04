import {
  WEATHER_BLEND_SECONDS,
  WEATHER_SLOT_SECONDS,
  slotNoise,
  weatherOfSlot,
  weatherSlotAt,
} from './weather.ts';

/**
 * How hard it rains (PRD 5.3): every rain slot of `weather.ts` is a drizzle, a steady rain, or
 * a heavy rain. The level is a second hash of the slot number, so it never changes which slots
 * rain: the schedule, the Rainmaker badge (`isRainingAt`), and the rain sound stay exactly as
 * `weather.ts` decides them. Like the weather, it is a pure function of the chain clock and the
 * same for every player; nothing here reads game state (CLAUDE.md section 9).
 */

export type RainLevel = 'drizzle' | 'rain' | 'heavy';

export const RAIN_LEVELS = ['drizzle', 'rain', 'heavy'] as const satisfies readonly RainLevel[];

/** Shares of the rain slots, in order: drizzle, then rain, then heavy rain. */
export const RAIN_LEVEL_SHARES: Readonly<Record<RainLevel, number>> = {
  drizzle: 0.35,
  rain: 0.45,
  heavy: 0.2,
};

/**
 * The strength of each level, 0 to 1: how much of the full downpour falls. The rain streaks,
 * the splashes, the ripples, the darkening of the sky, and the wetness of the ground scale by it.
 */
export const RAIN_LEVEL_STRENGTH: Readonly<Record<RainLevel, number>> = {
  drizzle: 0.3,
  rain: 0.62,
  heavy: 1,
};

/** Mixed into the slot number so the level is drawn independently of the weather kind. */
const LEVEL_SALT = 0x2f6b_1c3d;

/** The level of rain a slot has if it rains. */
export function rainLevelOfSlot(slot: number): RainLevel {
  const u = slotNoise(Math.trunc(slot) ^ LEVEL_SALT);
  if (u < RAIN_LEVEL_SHARES.drizzle) return 'drizzle';
  if (u < RAIN_LEVEL_SHARES.drizzle + RAIN_LEVEL_SHARES.rain) return 'rain';
  return 'heavy';
}

/** The rain strength of a slot: 0 when it does not rain. */
export function slotRainStrength(slot: number): number {
  return weatherOfSlot(slot) === 'rain' ? RAIN_LEVEL_STRENGTH[rainLevelOfSlot(slot)] : 0;
}

/**
 * The rain strength at a chain time, 0 to 1. It eases from the last slot's strength to its own
 * over the same `WEATHER_BLEND_SECONDS` and with the same curve as `weatherMixAt`, so a shower
 * starts and stops together with the rain share of the weather mix.
 */
export function rainStrengthAt(seconds: number): number {
  const slot = weatherSlotAt(seconds);
  const current = slotRainStrength(slot);
  const previous = slotRainStrength(slot - 1);
  const into = seconds - slot * WEATHER_SLOT_SECONDS;
  const t = Math.min(1, Math.max(0, into / WEATHER_BLEND_SECONDS));
  const blend = t * t * (3 - 2 * t);
  return previous + (current - previous) * blend;
}

/** The strength of a level, for a pinned sky. */
export function strengthOfLevel(level: RainLevel): number {
  return RAIN_LEVEL_STRENGTH[level];
}

/** Seconds for the ground to soak through once it rains, and to dry once it stops. */
export const SOAK_SECONDS = 25;
export const DRY_SECONDS = 150;

/**
 * How wet the ground is after `delta` seconds of rain at `strength`, 0 to 1, from `wetness`.
 * The ground soaks quickly toward the wetness the rain can give (a drizzle only dampens it) and
 * dries slowly once the rain eases, so roads still shine for a while after a shower.
 */
export function stepWetness(wetness: number, strength: number, delta: number): number {
  const goal = strength <= 0 ? 0 : Math.min(1, 0.45 + 0.55 * strength);
  const seconds = goal > wetness ? SOAK_SECONDS : DRY_SECONDS;
  const k = 1 - Math.exp(-Math.max(0, delta) / seconds);
  const next = wetness + (goal - wetness) * k;
  return Math.min(1, Math.max(0, next));
}
