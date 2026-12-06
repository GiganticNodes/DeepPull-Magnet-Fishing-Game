import type { AnimalSpecies } from '../../entities/animals/species.ts';
import { LeafBurst } from '../foliage/leaf-burst.ts';

/**
 * The feathers a bird loses when a vehicle hits it (presentation only): a small puff that
 * flutters down and fades, moved by the plants' leaf particles (`foliage/leaf-burst.ts`: a fixed
 * pool, no allocation) and drawn as one instanced batch (`scenes/world/FeatherPuff.tsx`). A bird
 * hit harder sheds a few more.
 */

/** The birds that shed feathers. */
const FEATHERED: ReadonlySet<AnimalSpecies> = new Set(['chicken', 'duck', 'kingfisher', 'eagle']);

/** The fewest and the most feathers of one puff, and the hit speed (m/s) of the most. */
export const FEWEST_FEATHERS = 4;
export const MOST_FEATHERS = 10;
const FULL_PUFF_SPEED = 10;

/** The one pool of feathers of the world. */
export const featherBurst = new LeafBurst(0xfea7);

/** How many feathers a hit at `speed` m/s knocks off a species (0 for one without feathers). */
export function featherCount(species: AnimalSpecies, speed: number): number {
  if (!FEATHERED.has(species) || !(speed > 0)) return 0;
  const share = Math.min(1, speed / FULL_PUFF_SPEED);
  return Math.round(FEWEST_FEATHERS + (MOST_FEATHERS - FEWEST_FEATHERS) * share);
}

/**
 * Sheds the feathers of a bird hit at (`x`, `ground`, `z`) and thrown at (`vx`, `vz`) m/s; its
 * body is `height` meters tall.
 */
export function puffFeathers(
  species: AnimalSpecies,
  x: number,
  ground: number,
  z: number,
  vx: number,
  vz: number,
  height: number,
): number {
  const count = featherCount(species, Math.hypot(vx, vz));
  if (count <= 0) return 0;
  featherBurst.emit({ kind: 'bush', x, z, base: ground, height, vx, vz }, count);
  return count;
}
