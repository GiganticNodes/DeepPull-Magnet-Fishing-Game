import type { SoundSlotId } from '../../assets/manifest.ts';
import type { AnimalSpecies } from '../../entities/animals/species.ts';
import type { HurtSeverity } from '../wildlife/animal-hurt.ts';

/**
 * What the animals sound like (PRD 16.1, sound inventory section 5.11): a call when one flees,
 * a yelp or squawk when one is run into, a thump when the vehicle knocks one, a cry of pain by
 * how hard it was hit, a quiet whimper now and then while it lies hurt or limps away, a bird's
 * fluttering, and now and then an idle call near the camera. Animal behavior never depends on
 * confidential state, so neither do these. Pure tables and small timers.
 */

/** The call of an animal that starts to flee. */
export const FLEE_SOUNDS: Readonly<Partial<Record<AnimalSpecies, SoundSlotId>>> = {
  duck: 'animal-duck',
  chicken: 'animal-chicken-squawk',
  'water-buffalo': 'animal-buffalo-startle',
  deer: 'animal-deer',
  'mouse-deer': 'animal-mouse-deer',
  dog: 'animal-dog',
  cat: 'animal-cat-hiss',
  eagle: 'animal-eagle',
  macaque: 'animal-macaque',
  kingfisher: 'animal-kingfisher',
  'monitor-lizard': 'animal-monitor-lizard-startle',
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
  'water-buffalo': 'animal-buffalo-idle',
  deer: 'animal-deer-idle',
  'mouse-deer': 'animal-mouse-deer-idle',
  eagle: 'animal-eagle',
  kingfisher: 'animal-kingfisher',
  macaque: 'animal-macaque',
  'monitor-lizard': 'animal-monitor-lizard-idle',
};

/** The cry of an animal the vehicle knocked over: pained, short, never graphic. */
export const HURT_SOUNDS: Readonly<Record<AnimalSpecies, SoundSlotId>> = {
  duck: 'animal-duck-hurt',
  chicken: 'animal-chicken-hurt',
  'water-buffalo': 'animal-buffalo-hurt',
  deer: 'animal-deer-hurt',
  'mouse-deer': 'animal-mouse-deer-hurt',
  dog: 'animal-dog-hurt',
  cat: 'animal-cat-hurt',
  eagle: 'animal-eagle-hurt',
  macaque: 'animal-macaque-hurt',
  'monitor-lizard': 'animal-monitor-lizard-hurt',
  kingfisher: 'animal-kingfisher-hurt',
};

/** A light hit (a stagger) gets a startled yelp where the species has one, else its cry. */
const LIGHT_HIT_SOUNDS: Readonly<Partial<Record<AnimalSpecies, SoundSlotId>>> = {
  dog: 'animal-dog-yelp',
  chicken: 'animal-chicken-squawk',
};

/** The quiet sound of a hurt animal now and then: a whimper, labored breath, a shaken call. */
export const WHIMPER_SOUNDS: Readonly<Record<AnimalSpecies, SoundSlotId>> = {
  duck: 'animal-duck-whimper',
  chicken: 'animal-chicken-whimper',
  'water-buffalo': 'animal-buffalo-whimper',
  deer: 'animal-deer-whimper',
  'mouse-deer': 'animal-mouse-deer-whimper',
  dog: 'animal-dog-whimper',
  cat: 'animal-cat-whimper',
  eagle: 'animal-eagle-whimper',
  macaque: 'animal-macaque-whimper',
  'monitor-lizard': 'animal-monitor-lizard-whimper',
  kingfisher: 'animal-kingfisher-whimper',
};

/** A knocked bird's wings beating on the ground and as it takes off. */
export const FLUTTER_SOUND: SoundSlotId = 'wing-flutter-distress';

/** The cry of a hit by its severity: which sound, and how loud (0 to 1). */
export function hurtCry(
  species: AnimalSpecies,
  severity: HurtSeverity,
): { readonly id: SoundSlotId; readonly gain: number } {
  if (severity === 'light') {
    const light = LIGHT_HIT_SOUNDS[species];
    return light === undefined ? { id: HURT_SOUNDS[species], gain: 0.7 } : { id: light, gain: 0.9 };
  }
  return { id: HURT_SOUNDS[species], gain: severity === 'hard' ? 1 : 0.85 };
}

/** One animal cries at most once in this many seconds, however often it is hit. */
export const CRY_COOLDOWN_SECONDS = 1.2;

/** True when an animal that last cried at `lastAt` (seconds of the frame clock) may cry now. */
export function cryAllowed(lastAt: number, now: number): boolean {
  return !(now - lastAt < CRY_COOLDOWN_SECONDS);
}

/** A whimper is quiet: this loud, at full level only up to this distance (meters). */
export const WHIMPER_GAIN = 0.65;
export const WHIMPER_METERS = 4;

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

/** The impulses (newton seconds) of the softest and the hardest knock a listener tells apart. */
const SOFT_KNOCK_IMPULSE = 5;
const HARD_KNOCK_IMPULSE = 2000;

/**
 * The loudness of the thud of a vehicle hitting an animal, by the impulse of the hit (newton
 * seconds, `systems/wildlife/animal-knock.ts`): from 0.3 for a chicken nudged to full for a
 * braced buffalo, even in decibels over the impulse's logarithm (each doubling a like step).
 */
export function knockImpactGain(impulse: number): number {
  if (!Number.isFinite(impulse) || impulse <= 0) return 0;
  const clamped = Math.min(HARD_KNOCK_IMPULSE, Math.max(SOFT_KNOCK_IMPULSE, impulse));
  const share =
    Math.log(clamped / SOFT_KNOCK_IMPULSE) / Math.log(HARD_KNOCK_IMPULSE / SOFT_KNOCK_IMPULSE);
  return 0.3 + 0.7 * share;
}

/** An animal at least this heavy (kilograms), or landing this fast (m/s), lands hard. */
export const HARD_LANDING_MASS = 15;
export const HARD_LANDING_SPEED = 5;

/** The thump of a thrown animal's first landing: soft or hard, and how loud by its speed. */
export function landingSound(
  mass: number,
  downSpeed: number,
): { readonly id: SoundSlotId; readonly gain: number } {
  const hard = mass >= HARD_LANDING_MASS || downSpeed >= HARD_LANDING_SPEED;
  const speed = Number.isFinite(downSpeed) ? Math.max(0, downSpeed) : 0;
  return { id: hard ? 'land-hard' : 'land-soft', gain: Math.min(1, 0.3 + speed / 8) };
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
