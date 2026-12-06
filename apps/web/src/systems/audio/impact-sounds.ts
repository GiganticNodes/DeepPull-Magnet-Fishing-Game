import type { SoundSlotId } from '../../assets/manifest.ts';
import { CRASH_FULL_SPEED, CRASH_MIN_SPEED } from '../driving/crash.ts';
import { dbToGain } from './audio-mix.ts';
import type { SoundRequestOptions } from './sound-bus.ts';
import type { ImpactMaterial } from './vehicle-feed.ts';

/**
 * The sound of a crash of the player's vehicle (audio v2, section A 5): picked by what it met
 * (`impact-material.ts`) and how hard (the speed lost into it, or the closing speed of a car),
 * louder the harder. A light knock is the material's light sound; from `HEAVY_IMPACT_SPEED` the
 * heavy one, and a hard hit on a car or metal throws glass, debris, and now and then a hubcap.
 * A hull sliding along something plays a scrape loop of its material while the contact lasts.
 * Pure.
 */

/** The lightest crash, dB under the hardest: a small bump is a clear knock, not a whisper. */
export const IMPACT_FLOOR_DB = -10;
/** Loudness of the lightest crash. */
export const LIGHTEST_IMPACT_GAIN = dbToGain(IMPACT_FLOOR_DB);
/** From this speed (m/s, about 29 km/h) a crash is heavy. */
export const HEAVY_IMPACT_SPEED = 8;
/** From this speed (m/s) glass breaks in a hit on a car or a metal post. */
export const GLASS_SPEED = 12;
/** From this speed (m/s) a hubcap may come off. */
export const HUBCAP_SPEED = 13;

/**
 * The loudness of a crash at `speed` m/s (the larger of the speed lost and the closing speed):
 * from the floor at the lightest crash to full at `CRASH_FULL_SPEED`, linear in decibels over
 * the logarithm of the speed. Loudness is heard in ratios, so each doubling of the impulse adds
 * the same step; a medium hit is already well up instead of crawling linearly from the floor.
 */
export function impactGain(speed: number): number {
  if (!Number.isFinite(speed) || speed <= 0) return 0;
  const clamped = Math.min(CRASH_FULL_SPEED, Math.max(CRASH_MIN_SPEED, speed));
  const share = Math.log(clamped / CRASH_MIN_SPEED) / Math.log(CRASH_FULL_SPEED / CRASH_MIN_SPEED);
  return dbToGain(IMPACT_FLOOR_DB * (1 - share));
}

export interface ImpactSound {
  readonly id: SoundSlotId;
  readonly options: SoundRequestOptions;
}

/** The first sound of a crash into a material, light or heavy. */
export function impactSlot(material: ImpactMaterial, heavy: boolean): SoundSlotId | undefined {
  switch (material) {
    case 'metal':
    case 'car':
      return heavy ? 'impact-metal-heavy' : 'impact-metal-light';
    case 'post':
      return 'vehicle-hit-post';
    case 'wood':
      return heavy ? 'vehicle-hit-fence' : 'impact-wood';
    case 'glass':
      return 'impact-glass';
    case 'stone':
      return 'impact-stone';
    case 'bush':
      return 'impact-bush';
    case 'tree':
      return 'impact-tree';
    case 'body':
      return 'vehicle-hit-person';
  }
}

/**
 * The sounds of one crash.
 *
 * @param speed The speed lost into the obstacle, or the closing speed of a car, m/s.
 * @param material What was met.
 * @param metCar True when another car was met (its own crunch layers over the impact).
 * @param random A source of numbers in [0, 1) (the hubcap).
 */
export function impactSounds(
  speed: number,
  material: ImpactMaterial,
  metCar: boolean,
  random: () => number = Math.random,
): readonly ImpactSound[] {
  const gain = impactGain(speed);
  if (gain <= 0) return [];
  const heavy = speed >= HEAVY_IMPACT_SPEED;
  const sounds: ImpactSound[] = [];
  const first = impactSlot(material, heavy);
  if (first !== undefined) sounds.push({ id: first, options: { gain } });
  // The vehicle's own body takes the blow too: a dull crunch under hard hits on solid things.
  if (heavy && material !== 'bush' && material !== 'body') {
    sounds.push({ id: 'vehicle-impact', options: { gain: gain * 0.6, delay: 0.01 } });
  }
  if (metCar || material === 'car') {
    sounds.push({ id: 'vehicle-hit-car', options: { gain: gain * 0.8, delay: 0.02 } });
  }
  const hard = material === 'car' || material === 'metal' || metCar;
  // A post bends and rings under a heavy hit: its metal layers under its own knock.
  if (material === 'post' && heavy) {
    sounds.push({ id: 'impact-metal-light', options: { gain: gain * 0.6, delay: 0.03 } });
  }
  if (hard && speed >= GLASS_SPEED) {
    sounds.push({ id: 'impact-glass', options: { gain: gain * 0.7, delay: 0.04 } });
  }
  if (heavy && material !== 'bush' && material !== 'body') {
    sounds.push({ id: 'debris-tinkle', options: { gain: gain * 0.6, delay: 0.35 } });
  }
  if (hard && speed >= HUBCAP_SPEED && random() < 0.35) {
    sounds.push({ id: 'hubcap-roll', options: { gain: gain * 0.6, delay: 0.7 } });
  }
  return sounds;
}

/** The scrape loop of a material, or undefined for one that does not scrape (a bush, a body). */
export function scrapeSlot(material: ImpactMaterial): SoundSlotId | undefined {
  switch (material) {
    case 'metal':
    case 'post':
    case 'car':
    case 'stone':
    case 'glass':
      return 'scrape-loop-metal';
    case 'wood':
    case 'tree':
      return 'scrape-loop-wood';
    case 'bush':
    case 'body':
      return undefined;
  }
}

/** The level of a scrape from the hull's sliding speed, m/s. */
export function scrapeLevel(slide: number): number {
  const t = Math.min(1, Math.max(0, (slide - 0.8) / 7));
  return 0.25 + 0.75 * t;
}

/** A vehicle faster than this (m/s) through a bush thrashes it instead of rustling it. */
export const BUSH_IMPACT_SPEED = 4;

/** The level of a vehicle thrashing through a bush at `speed` m/s, 0 below `BUSH_IMPACT_SPEED`. */
export function bushImpactGain(speed: number): number {
  if (!(speed >= BUSH_IMPACT_SPEED)) return 0;
  return Math.min(1, 0.35 + 0.65 * ((speed - BUSH_IMPACT_SPEED) / 12));
}
