import type { SoundSlotId } from '../../assets/manifest.ts';
import { CLEAR_DAY, type OutdoorConditions } from './soundscape.ts';

/**
 * How the rest of the game talks to the audio system without loading it: a screen asks for a
 * sound (`emitSound('buy')` once a purchase is paid), and the living world reports night and
 * rain. Both are cheap no-ops while no audio runs, and nothing here imports the engine, so DOM code
 * of the landing bundle may call it.
 */

/**
 * How one asked-for sound plays: its loudness, 0 to 1, a delay in seconds, and optionally where
 * in the world it sounds (meters) with the distance up to which it plays at full level.
 */
export interface SoundRequestOptions {
  readonly gain?: number;
  readonly delay?: number;
  readonly at?: { readonly x: number; readonly y: number; readonly z: number };
  readonly refDistance?: number;
}

type SoundListener = (id: SoundSlotId, options: SoundRequestOptions) => void;
type CoinListener = (value: number) => void;
type ConditionsListener = (conditions: OutdoorConditions) => void;

const soundListeners = new Set<SoundListener>();
const coinListeners = new Set<CoinListener>();
const conditionListeners = new Set<ConditionsListener>();
let conditions: OutdoorConditions = CLEAR_DAY;

/** Plays a sound slot once, when audio runs and the slot is available. */
export function emitSound(id: SoundSlotId, options: SoundRequestOptions = {}): void {
  for (const listener of [...soundListeners]) listener(id, options);
}

/** Listens for sounds asked for with `emitSound`. Returns the function that stops listening. */
export function onSoundRequest(listener: SoundListener): () => void {
  soundListeners.add(listener);
  return () => {
    soundListeners.delete(listener);
  };
}

/**
 * Coins pour in: `value` coins were just added to the balance the HUD shows (a sale, a reward, a
 * bounty). The audio ticks a cascade of coins sized by the value (`coinTicks` of
 * `reward-mix.ts`).
 */
export function emitCoins(value: number): void {
  if (!Number.isFinite(value) || value <= 0) return;
  for (const listener of [...coinListeners]) listener(value);
}

/** Listens for coins asked for with `emitCoins`. Returns the function that stops listening. */
export function onCoinRequest(listener: CoinListener): () => void {
  coinListeners.add(listener);
  return () => {
    coinListeners.delete(listener);
  };
}

/**
 * Tells the audio whether it is night and whether it rains (PRD 16.3: crickets and rain over
 * the ambience of the area). The day and night cycle and the weather call it when they change.
 */
export function setOutdoorConditions(next: OutdoorConditions): void {
  const heavy = next.heavy === true;
  if (
    next.night === conditions.night &&
    next.rain === conditions.rain &&
    heavy === (conditions.heavy === true)
  ) {
    return;
  }
  conditions = { night: next.night, rain: next.rain, heavy };
  for (const listener of [...conditionListeners]) listener(conditions);
}

export function outdoorConditions(): OutdoorConditions {
  return conditions;
}

/** Listens for night and rain. Returns the function that stops listening. */
export function onOutdoorConditions(listener: ConditionsListener): () => void {
  conditionListeners.add(listener);
  return () => {
    conditionListeners.delete(listener);
  };
}
