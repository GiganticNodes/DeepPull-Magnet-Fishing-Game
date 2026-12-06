import type { SoundSlotId } from '../../assets/manifest.ts';
import type { AnimalSpecies } from '../../entities/animals/species.ts';

/**
 * What the animals sound like (PRD 16.1, sound inventory section 5.8): a call when one flees,
 * a yelp or squawk when one is run into, a thump when the vehicle knocks one, and now and then
 * an idle call near the camera. Animal behavior never depends on confidential state, so neither
 * do these. Pure tables and a small idle timer.
 */

/** The call of an animal that starts to flee. */
export const FLEE_SOUNDS: Readonly<Partial<Record<AnimalSpecies, SoundSlotId>>> = {
  duck: 'animal-duck',
  chicken: 'animal-chicken-squawk',
  'water-buffalo': 'animal-buffalo',
  deer: 'animal-deer',
  'mouse-deer': 'animal-mouse-deer',
  dog: 'animal-dog',
  cat: 'animal-cat-hiss',
  eagle: 'animal-eagle',
  macaque: 'animal-macaque',
  kingfisher: 'animal-kingfisher',
};

/** What a fleeing animal's body adds: hooves on twigs, wings taking off. */
export const FLEE_EXTRAS: Readonly<Partial<Record<AnimalSpecies, SoundSlotId>>> = {
  deer: 'twig-snap',
  'mouse-deer': 'twig-snap',
  kingfisher: 'wing-flaps',
  eagle: 'wing-flaps',
  duck: 'wing-flaps',
};

/** The sound of an animal that is run into or bumped. */
export const BUMP_SOUNDS: Readonly<Partial<Record<AnimalSpecies, SoundSlotId>>> = {
  ...FLEE_SOUNDS,
  dog: 'animal-dog-yelp',
  cat: 'animal-cat-hiss',
  chicken: 'animal-chicken-squawk',
};

/** The idle call of an animal near the camera, now and then. */
export const IDLE_SOUNDS: Readonly<Partial<Record<AnimalSpecies, SoundSlotId>>> = {
  duck: 'animal-duck',
  chicken: 'animal-chicken',
  dog: 'animal-dog',
  cat: 'animal-cat',
  'water-buffalo': 'animal-buffalo',
  eagle: 'animal-eagle',
  kingfisher: 'animal-kingfisher',
  macaque: 'animal-macaque',
};

/** Idle calls play only this close to the camera, meters. */
export const IDLE_METERS = 22;
/** Seconds between two idle calls of the same species, at least and at most. */
export const IDLE_GAP_SECONDS: readonly [number, number] = [9, 24];

/** The loudness of a knock by the vehicle, by its speed in m/s: a nudge is soft. */
export function knockGain(speed: number): number {
  const value = Math.abs(speed);
  if (!Number.isFinite(value) || value <= 0) return 0;
  return Math.min(1, 0.25 + value / 12);
}

/**
 * Spaces the idle calls of each species: `due` says whether a species near the camera may call
 * now, and sets its next call a random gap later.
 */
export class IdleCalls {
  private readonly next = new Map<AnimalSpecies, number>();

  private readonly random: () => number;

  constructor(random: () => number) {
    this.random = random;
  }

  due(species: AnimalSpecies, elapsed: number): boolean {
    const [low, high] = IDLE_GAP_SECONDS;
    const at = this.next.get(species);
    if (at === undefined) {
      // The first call of a species waits a part of a gap, so a herd does not call on arrival.
      this.next.set(species, elapsed + low * this.random());
      return false;
    }
    if (elapsed < at) return false;
    this.next.set(species, elapsed + low + (high - low) * this.random());
    return true;
  }
}
