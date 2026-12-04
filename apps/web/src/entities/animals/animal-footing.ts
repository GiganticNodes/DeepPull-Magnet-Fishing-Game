import type { GroundProbe } from './animal-brain.ts';

/**
 * Where an animal may stand (PRD 5.3): on the terrain and the walkable ground of an area (roads,
 * slabs, steps, a location's own ground), never on a vehicle, a roof, a prop, or a counter. The
 * ground probe of `Animals.tsx` casts a ray down and asks `townFooting` about what it hit; a
 * check twice a second asks `nearestFooting` to set an animal that stands where the probe no
 * longer allows back on the ground beside it. Pure, presentation only.
 */

/** In Town, standable ground lies within this height of the terrain, in meters (kerbs, slabs). */
export const TOWN_FOOTING_SLACK = 0.2;

/** What a ray straight down met first. */
export interface DownHit {
  /** The height of the surface it met, in meters. */
  readonly height: number;
  /** A building, a rock, a trunk, a bench, a counter, a character: never ground. */
  readonly solid: boolean;
  /** A collider that rides on a body that moves (a vehicle, the player): never ground. */
  readonly moving: boolean;
}

/** The height an animal stands at over a point of Town, or undefined where it may not stand. */
export function townFooting(terrain: number, hit: DownHit | undefined): number | undefined {
  if (hit === undefined || hit.solid || hit.moving) return undefined;
  if (Math.abs(hit.height - terrain) > TOWN_FOOTING_SLACK) return undefined;
  return hit.height;
}

/** The rings searched around a spot, in meters, and the points tried on each. */
const RING_STEP = 0.5;
const RING_COUNT = 8;
const RING_POINTS = 12;

/**
 * The nearest point to (`x`, `z`) where the probe lets the animal stand, searched on rings of
 * half a meter out to four meters, the spot itself first; undefined when none is found (the
 * caller sends the animal home).
 */
export function nearestFooting(
  x: number,
  z: number,
  ground: GroundProbe,
): { x: number; y: number; z: number } | undefined {
  const here = ground(x, z);
  if (here !== undefined) return { x, y: here, z };
  for (let ring = 1; ring <= RING_COUNT; ring += 1) {
    const radius = ring * RING_STEP;
    for (let point = 0; point < RING_POINTS; point += 1) {
      const angle = (point / RING_POINTS) * Math.PI * 2;
      const px = x + Math.sin(angle) * radius;
      const pz = z + Math.cos(angle) * radius;
      const y = ground(px, pz);
      if (y !== undefined) return { x: px, y, z: pz };
    }
  }
  return undefined;
}
