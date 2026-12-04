import type { SoundSlotId } from '../../assets/manifest.ts';
import { CLEAR_DAY, type OutdoorConditions } from './soundscape.ts';

/**
 * How the rest of the game talks to the audio system without loading it: a screen asks for a
 * sound (`emitSound('buy')` once a purchase is paid), and the living world reports night and
 * rain. Both are cheap no-ops while no audio runs, and nothing here imports the engine, so DOM code
 * of the landing bundle may call it.
 */

type SoundListener = (id: SoundSlotId) => void;
type ConditionsListener = (conditions: OutdoorConditions) => void;

const soundListeners = new Set<SoundListener>();
const conditionListeners = new Set<ConditionsListener>();
let conditions: OutdoorConditions = CLEAR_DAY;

/** Plays a sound slot once, when audio runs and the slot is available. */
export function emitSound(id: SoundSlotId): void {
  for (const listener of [...soundListeners]) listener(id);
}

/** Listens for sounds asked for with `emitSound`. Returns the function that stops listening. */
export function onSoundRequest(listener: SoundListener): () => void {
  soundListeners.add(listener);
  return () => {
    soundListeners.delete(listener);
  };
}

/**
 * Tells the audio whether it is night and whether it rains (PRD 16.3: crickets and rain over
 * the ambience of the area). The day and night cycle and the weather call it when they change.
 */
export function setOutdoorConditions(next: OutdoorConditions): void {
  if (next.night === conditions.night && next.rain === conditions.rain) return;
  conditions = { night: next.night, rain: next.rain };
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
