/**
 * The weather of the living world (PRD 5.3): clear, overcast, or rain, purely visual. Like the
 * clock (`time-of-day/clock.ts`) it is a pure function of the chain clock: the timeline is cut
 * into slots of `WEATHER_SLOT_SECONDS`, each slot draws its weather from a hash of its number,
 * and a new slot blends in from the one before over `WEATHER_BLEND_SECONDS`. Every player sees
 * the same sky, and the Rainmaker badge (PRD 8.16) reads the block time of the player's own
 * casts through `isRainingAt`, so what the sky showed is what the badge counts. Nothing here
 * reads game state (CLAUDE.md section 9). The world reads it at the time of its one smooth clock
 * (`time-of-day/world-time.ts`, `shownSeconds`), so a slot turns over as gently as the sky.
 */

export type WeatherKind = 'clear' | 'overcast' | 'rain';

export const WEATHER_KINDS = [
  'clear',
  'overcast',
  'rain',
] as const satisfies readonly WeatherKind[];

/** Real seconds per weather slot: six in game hours. */
export const WEATHER_SLOT_SECONDS = 360;
/** Real seconds over which a new slot's weather replaces the last one's. */
export const WEATHER_BLEND_SECONDS = 60;

/** Shares of the slots, in order: clear, then overcast, then rain. */
export const WEATHER_SHARES: Readonly<Record<WeatherKind, number>> = {
  clear: 0.5,
  overcast: 0.26,
  rain: 0.24,
};

/** Seed of the weather hash: changing it changes every season's weather. */
const WEATHER_SEED = 0x5eed_7a1e;

/** A uniform number in [0, 1) from an integer, the same on every client. */
export function slotNoise(slot: number): number {
  // Two rounds of a 32 bit integer mix (lowbias32) over the slot and the seed.
  let x = (Math.trunc(slot) ^ WEATHER_SEED) >>> 0;
  x = (x ^ (x >>> 16)) >>> 0;
  x = Math.imul(x, 0x7feb352d) >>> 0;
  x = (x ^ (x >>> 15)) >>> 0;
  x = Math.imul(x, 0x846ca68b) >>> 0;
  x = (x ^ (x >>> 16)) >>> 0;
  return x / 0x1_0000_0000;
}

/** The weather drawn for a slot. */
export function weatherOfSlot(slot: number): WeatherKind {
  const u = slotNoise(slot);
  if (u < WEATHER_SHARES.clear) return 'clear';
  if (u < WEATHER_SHARES.clear + WEATHER_SHARES.overcast) return 'overcast';
  return 'rain';
}

/** The slot that holds a chain time. */
export function weatherSlotAt(seconds: number): number {
  return Math.floor(seconds / WEATHER_SLOT_SECONDS);
}

/**
 * How much of the sky is grey and how much rain falls, each 0 to 1. Rain never falls from a
 * clear sky: `rain` is at most `overcast`.
 */
export interface WeatherMix {
  overcast: number;
  rain: number;
}

const OVERCAST: Readonly<Record<WeatherKind, number>> = { clear: 0, overcast: 1, rain: 1 };
const RAIN: Readonly<Record<WeatherKind, number>> = { clear: 0, overcast: 0, rain: 1 };

/** Writes the mix of one kind of weather into `out`. */
export function mixOfKind(kind: WeatherKind, out: WeatherMix): WeatherMix {
  out.overcast = OVERCAST[kind];
  out.rain = RAIN[kind];
  return out;
}

/**
 * The weather mix at a chain time, written into `out` without allocating. During the first
 * `WEATHER_BLEND_SECONDS` of a slot it eases from the last slot's weather to its own.
 */
export function weatherMixAt(seconds: number, out: WeatherMix): WeatherMix {
  const slot = weatherSlotAt(seconds);
  const current = weatherOfSlot(slot);
  const previous = weatherOfSlot(slot - 1);
  const into = seconds - slot * WEATHER_SLOT_SECONDS;
  const t = Math.min(1, Math.max(0, into / WEATHER_BLEND_SECONDS));
  const blend = t * t * (3 - 2 * t);
  out.overcast = OVERCAST[previous] + (OVERCAST[current] - OVERCAST[previous]) * blend;
  out.rain = RAIN[previous] + (RAIN[current] - RAIN[previous]) * blend;
  return out;
}

/** The share of rain from which it counts as raining: for the badge, the sound, the puddles. */
export const RAINING_THRESHOLD = 0.5;

const SCRATCH: WeatherMix = { overcast: 0, rain: 0 };

/** True when it rains at a chain time: the rule of the Rainmaker badge. */
export function isRainingAt(seconds: number): boolean {
  return weatherMixAt(seconds, SCRATCH).rain >= RAINING_THRESHOLD;
}

/** The weather that dominates a mix, for the clock in the HUD. */
export function weatherKindOfMix(mix: Readonly<WeatherMix>): WeatherKind {
  if (mix.rain >= RAINING_THRESHOLD) return 'rain';
  return mix.overcast >= 0.5 ? 'overcast' : 'clear';
}
