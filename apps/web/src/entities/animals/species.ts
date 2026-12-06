import type { SpeciesId } from '../../knowledge/wildlife.ts';
import type { AnimalState } from './animal-brain.ts';

/**
 * How each animal of the living world behaves (PRD 5.3): decorative, idle, walking, and fleeing
 * from vehicles and from a player who walks right up to it. The eagle only perches, and the
 * chicken walks and pecks without fleeing until it is run into. Presentation constants of the client: nothing here
 * is a game rule, and nothing reads game state (CLAUDE.md section 9).
 */

/** The species with a model: every species of the wildlife journal but the fireflies. */
export type AnimalSpecies = Exclude<SpeciesId, 'fireflies'>;

/** When a species is out. */
export type ActiveHours = 'always' | 'day';

export interface SpeciesTraits {
  /** Meters per second while walking (or swimming); 0 for an animal that never moves. */
  readonly walkSpeed: number;
  /** Meters per second while fleeing; 0 for an animal that never flees. */
  readonly fleeSpeed: number;
  /** True for the chicken: it pecks at feed between walks. */
  readonly pecks: boolean;
  /** True for the duck: it lives on the water instead of the land. */
  readonly swims: boolean;
  /** Seconds an idle (or a peck) lasts, at least and at most. */
  readonly idleSeconds: readonly [number, number];
  /** Meters a walk covers, at least and at most. */
  readonly walkMeters: readonly [number, number];
  /** A moving vehicle closer than this makes the animal flee, in meters. */
  readonly vehicleReach: number;
  /** A player on foot closer than this makes the animal flee, in meters. */
  readonly walkerReach: number;
  /** How far one flight takes it, in meters. */
  readonly fleeMeters: number;
  /** Turning speed, in radians per second. */
  readonly turnRate: number;
  readonly hours: ActiveHours;
  /** True for an animal that takes cover from the rain. */
  readonly shelters: boolean;
  /** True for the big animals whose shadow shows. */
  readonly castShadows: boolean;
  /** True for the eagle: it perches on the highest ground near its home, rocks included. */
  readonly perches: boolean;
  /**
   * The body seen from above, a capsule along the heading: its radius and the half length of
   * its spine (nose to rump, the tail of the lizard included), in meters. The player, the
   * vehicle, and the other animals keep out of it (`animal-bodies.ts`).
   */
  readonly bodyRadius: number;
  readonly bodyHalfLength: number;
  /** Body mass in kilograms: a light animal is shoved aside, a heavy one stops the player. */
  readonly mass: number;
  /** How high a startled animal hops (the chicken's flutter, the dog's jump back), in meters. */
  readonly hopMeters: number;
  /**
   * Meters per second of the flight after a bump, for the animals that never flee from a
   * player who only walks close (the chicken scatters); the faster of this and `fleeSpeed`.
   */
  readonly bumpSpeed: number;
  /** How far the flight after a bump takes it, in meters. */
  readonly bumpMeters: number;
}

const BASE: SpeciesTraits = {
  walkSpeed: 0.8,
  fleeSpeed: 4,
  pecks: false,
  swims: false,
  idleSeconds: [3, 9],
  walkMeters: [3, 9],
  vehicleReach: 14,
  walkerReach: 3.5,
  fleeMeters: 14,
  turnRate: 3,
  hours: 'always',
  shelters: false,
  castShadows: false,
  perches: false,
  bodyRadius: 0.2,
  bodyHalfLength: 0.2,
  mass: 10,
  hopMeters: 0,
  bumpSpeed: 0,
  bumpMeters: 6,
};

export const SPECIES_TRAITS: Readonly<Record<AnimalSpecies, SpeciesTraits>> = {
  duck: {
    ...BASE,
    walkSpeed: 0.45,
    fleeSpeed: 1.6,
    swims: true,
    walkMeters: [2, 6],
    vehicleReach: 0,
    walkerReach: 4,
    fleeMeters: 6,
    bodyRadius: 0.15,
    bodyHalfLength: 0.1,
    mass: 1.2,
  },
  chicken: {
    ...BASE,
    walkSpeed: 0.55,
    fleeSpeed: 0,
    pecks: true,
    idleSeconds: [2, 6],
    walkMeters: [1, 4],
    hours: 'day',
    shelters: true,
    bodyRadius: 0.15,
    bodyHalfLength: 0.06,
    mass: 2,
    hopMeters: 0.35,
    bumpSpeed: 2,
    bumpMeters: 3.5,
  },
  'water-buffalo': {
    ...BASE,
    walkSpeed: 0.9,
    fleeSpeed: 2.6,
    idleSeconds: [6, 16],
    walkMeters: [4, 10],
    vehicleReach: 10,
    walkerReach: 2.5,
    fleeMeters: 10,
    turnRate: 1.2,
    castShadows: true,
    bodyRadius: 0.55,
    bodyHalfLength: 0.75,
    mass: 500,
  },
  deer: {
    ...BASE,
    walkSpeed: 1.1,
    fleeSpeed: 6.5,
    vehicleReach: 22,
    walkerReach: 9,
    fleeMeters: 22,
    turnRate: 2.5,
    castShadows: true,
    bodyRadius: 0.28,
    bodyHalfLength: 0.45,
    mass: 70,
    hopMeters: 0.3,
  },
  dog: {
    ...BASE,
    walkSpeed: 1.2,
    fleeSpeed: 4.5,
    // A town dog lets people pass close; one that is run into jumps back and trots off.
    walkerReach: 1,
    castShadows: true,
    bodyRadius: 0.2,
    bodyHalfLength: 0.3,
    mass: 22,
    hopMeters: 0.25,
  },
  cat: {
    ...BASE,
    // A real sized domestic cat (ear tips 0.37 m, 0.36 m nose to rump): the speeds of its walk
    // and flee clips, so the planted paws do not slide (`species-size.test.ts`).
    walkSpeed: 0.43,
    fleeSpeed: 3.5,
    walkerReach: 2.5,
    shelters: true,
    bodyRadius: 0.09,
    bodyHalfLength: 0.1,
    mass: 4,
    hopMeters: 0.3,
  },
  eagle: {
    ...BASE,
    walkSpeed: 0,
    fleeSpeed: 0,
    idleSeconds: [20, 40],
    vehicleReach: 0,
    walkerReach: 0,
    hours: 'day',
    shelters: true,
    perches: true,
    bodyRadius: 0.22,
    bodyHalfLength: 0.05,
    mass: 5,
    hopMeters: 0.2,
  },
  'mouse-deer': {
    ...BASE,
    walkSpeed: 0.7,
    fleeSpeed: 4.5,
    walkerReach: 6,
    fleeMeters: 12,
    bodyRadius: 0.12,
    bodyHalfLength: 0.2,
    mass: 2,
    hopMeters: 0.25,
  },
  'monitor-lizard': {
    ...BASE,
    walkSpeed: 0.5,
    fleeSpeed: 2.8,
    idleSeconds: [8, 20],
    walkMeters: [2, 6],
    walkerReach: 4,
    fleeMeters: 8,
    turnRate: 1.5,
    hours: 'day',
    shelters: true,
    bodyRadius: 0.16,
    bodyHalfLength: 0.55,
    mass: 20,
  },
  macaque: {
    ...BASE,
    walkSpeed: 0.9,
    fleeSpeed: 4.2,
    walkerReach: 5,
    hours: 'day',
    bodyRadius: 0.2,
    bodyHalfLength: 0.15,
    mass: 8,
    hopMeters: 0.35,
  },
  kingfisher: {
    ...BASE,
    walkSpeed: 0.3,
    fleeSpeed: 3,
    walkMeters: [0.5, 2],
    walkerReach: 5,
    fleeMeters: 10,
    hours: 'day',
    shelters: true,
    bodyRadius: 0.06,
    bodyHalfLength: 0.04,
    mass: 0.05,
    hopMeters: 0.25,
  },
};

/** A flight slower than this share of the species' flee speed is a limp: a hurried walk. */
const LIMP_CLIP_SHARE = 0.6;

/**
 * The clips a species' model plays (PRD 15.3 group 11): the eagle idles only. A flight at
 * `flightSpeed` well under the species' flee speed (limping away after a knock) hurries the walk
 * clip instead of the run.
 */
export function clipOf(
  mode: 'idle' | 'walk' | 'peck' | 'flee',
  species: AnimalSpecies,
  flightSpeed?: number,
): string {
  if (species === 'eagle') return 'idle';
  if (mode === 'peck') return species === 'chicken' ? 'peck' : 'idle';
  if (mode === 'flee') {
    if (species === 'chicken') return 'walk';
    const limping =
      flightSpeed !== undefined &&
      flightSpeed < SPECIES_TRAITS[species].fleeSpeed * LIMP_CLIP_SHARE;
    return limping ? 'walk' : 'flee';
  }
  return mode;
}

/** Clips played faster than authored (a walk hurried into a scurry) at most this much. */
const MOST_CLIP_RATE = 3;

/**
 * How fast a clip runs for the pace of the animal: a walk clip carried through a flight (the
 * chicken has no run clip) is hurried to match, up to `MOST_CLIP_RATE`; every other clip runs
 * at its own pace.
 */
export function clipRate(
  state: Pick<AnimalState, 'mode' | 'flightSpeed'>,
  traits: SpeciesTraits,
  clip: string,
): number {
  if (state.mode !== 'flee' || clip !== 'walk' || traits.walkSpeed <= 0) return 1;
  return Math.max(1, Math.min(MOST_CLIP_RATE, state.flightSpeed / traits.walkSpeed));
}

/**
 * Whether a species is out at a time and in a weather: day animals sleep through the night out
 * of sight, and the shy ones take cover from the rain.
 */
export function isOut(species: AnimalSpecies, night: boolean, raining: boolean): boolean {
  const traits = SPECIES_TRAITS[species];
  if (traits.hours === 'day' && night) return false;
  return !(traits.shelters && raining);
}
