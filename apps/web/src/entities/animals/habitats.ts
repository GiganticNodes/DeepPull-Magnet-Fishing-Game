import type { LocationId } from '@deeppull/game-data';

import { frameToWorld, lakeFrame } from '../../systems/locations/location-data.ts';
import { placeOf, type Place } from '../../systems/world-layout.ts';
import type { AnimalSpecies } from './species.ts';

/**
 * Where the animals of the living world live (PRD 5.3, 8.16, 15.3 group 11): a few herds per
 * area, matching the hints of the wildlife journal. Village Pond keeps the farm animals and the
 * ducks, Forest Lake the forest animals, City River the town animals of the embankment, Quarry
 * Lake the eagle and the monitor lizards, and Town its dogs, cats, and chickens. Fireflies are
 * particles over the water (`scenes/sky/Fireflies.tsx`), not a herd.
 *
 * A lake herd's home is a point of the lake's frame (`across`, `toward`: the landing is at
 * negative `toward`, the water spans about 25 meters each way); a Town herd's home is a point
 * from the junction. Each animal starts at a random dry (or, for a duck, wet) point near its
 * home, so a home only has to be roughly right.
 */

export interface Herd {
  readonly species: AnimalSpecies;
  readonly count: number;
  /** The area: a lake, or 0 for Town. */
  readonly area: LocationId;
  /** The home: frame coordinates at a lake, meters east and south of the junction in Town. */
  readonly home: readonly [number, number];
  /** The animals walk within this distance of home, in meters. */
  readonly radius: number;
}

export const HERDS: readonly Herd[] = [
  // Village Pond: the farm by the pond.
  { species: 'chicken', count: 5, area: 1, home: [-36, -12], radius: 7 },
  { species: 'duck', count: 4, area: 1, home: [6, 2], radius: 14 },
  { species: 'water-buffalo', count: 2, area: 1, home: [36, 8], radius: 10 },
  // Forest Lake.
  { species: 'deer', count: 3, area: 2, home: [36, 14], radius: 12 },
  { species: 'mouse-deer', count: 2, area: 2, home: [-34, 18], radius: 9 },
  { species: 'macaque', count: 3, area: 2, home: [-32, -12], radius: 8 },
  { species: 'kingfisher', count: 1, area: 2, home: [24, -20], radius: 4 },
  // City River: the embankment on the landing side.
  { species: 'dog', count: 1, area: 3, home: [14, -30], radius: 8 },
  { species: 'cat', count: 2, area: 3, home: [-30, -30], radius: 6 },
  { species: 'kingfisher', count: 1, area: 3, home: [26, -22], radius: 4 },
  { species: 'duck', count: 2, area: 3, home: [-12, 2], radius: 12 },
  // Quarry Lake.
  { species: 'eagle', count: 1, area: 4, home: [-30, 28], radius: 8 },
  { species: 'monitor-lizard', count: 2, area: 4, home: [30, -10], radius: 8 },
  // Town.
  // The garage dogs: the yard in front of the workshop, by the mechanic, off to the side of
  // the view from the spawn so they never line up behind the parked vehicle.
  { species: 'dog', count: 2, area: 0, home: [19, 18], radius: 5 },
  { species: 'cat', count: 2, area: 0, home: [-18, 20], radius: 5 },
  { species: 'chicken', count: 3, area: 0, home: [-20, -38], radius: 6 },
];

/** The world point of a herd's home. */
export function homeOf(herd: Herd): Place {
  if (herd.area === 0) {
    const town = placeOf(0);
    return { x: town.x + herd.home[0], z: town.z + herd.home[1] };
  }
  return frameToWorld(lakeFrame(herd.area), herd.home[0], herd.home[1]);
}

/** Every animal of the world, one entry per animal, in herd order. */
export interface AnimalSlot {
  readonly herd: Herd;
  /** The index of the animal within its herd. */
  readonly index: number;
}

export function animalSlots(herds: readonly Herd[] = HERDS): AnimalSlot[] {
  return herds.flatMap((herd) =>
    Array.from({ length: herd.count }, (_, index) => ({ herd, index })),
  );
}

/**
 * A small deterministic random source (mulberry32): each animal gets its own seed, so the herds
 * start in the same spots on every visit and tests can repeat a walk.
 */
export function seededRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}
