import type { RigStage } from './rig-stage.ts';

/**
 * What the cast magnet does to the water (presentation only): the splash where it lands, a ring
 * where it breaks the surface on the way out, the small rings of the bubbles while it sinks, and
 * the slow rings of the rope cutting the water while it is dragged. The fishing rig writes
 * `magnetWater` in its frame loop and the world's water reads it (`WorldWater.tsx`), as it reads
 * the swimmer's splashes: one ripple path for the whole world.
 */

/** What the magnet does to the water as a stage begins: a splash, a ring, or nothing. */
export type MagnetStir = 'splash' | 'ring' | undefined;

/** Stages that end with the magnet coming up through the surface. */
const BREAKS_SURFACE: ReadonlySet<RigStage | 'rest'> = new Set([
  'surface',
  'blast',
  'slack',
  'giveUp',
]);
/** Stages in which the magnet is under the water. */
const UNDER: ReadonlySet<RigStage | 'rest'> = new Set(['sink', 'tighten', 'pull', 'stuck']);

/** The stir as a stage begins: the landing splashes, coming out of the water rings once. */
export function magnetStir(
  stage: RigStage | 'rest',
  previous: RigStage | 'rest' | undefined,
): MagnetStir {
  if (stage === previous) return undefined;
  if (stage === 'sink') return 'splash';
  if (BREAKS_SURFACE.has(stage) && previous !== undefined && UNDER.has(previous)) return 'ring';
  return undefined;
}

/**
 * Seconds between the small rings of a stage under the water, or undefined above it: the
 * bubbles of the sinking magnet come quickly, the rope dragged along the bottom rings slowly,
 * and a stuck line shivers the water faster.
 */
export function magnetBeat(stage: RigStage | 'rest'): number | undefined {
  switch (stage) {
    case 'sink':
      return 0.28;
    case 'tighten':
      return 1.2;
    case 'pull':
      return 0.9;
    case 'stuck':
      return 0.5;
    default:
      return undefined;
  }
}

/** The strength of the magnet's rings by kind. */
export const MAGNET_SPLASH_STRENGTH = 2.2;
export const MAGNET_RING_STRENGTH = 0.9;
export const MAGNET_BUBBLE_STRENGTH = 0.35;

/**
 * The magnet's stirs of this frame, written by the rig and read by the water. A new splash or
 * ring bumps its counter; the water spawns one ring per change.
 */
export const magnetWater = {
  splashes: 0,
  rings: 0,
  beats: 0,
  /** The strength of the newest beat ring. */
  beatStrength: 0,
  /** Where the newest stir happened. */
  x: 0,
  z: 0,
  /**
   * Other anglers' casts at the shared lake (public events), as world points `x, z` pairs: the
   * water keeps a soft ring at each while the player fishes there.
   */
  others: new Float32Array(0),
};

/** A new splash at `(x, z)`. */
export function stirSplash(x: number, z: number): void {
  magnetWater.x = x;
  magnetWater.z = z;
  magnetWater.splashes += 1;
}

/** A ring at `(x, z)` as the magnet comes out. */
export function stirRing(x: number, z: number): void {
  magnetWater.x = x;
  magnetWater.z = z;
  magnetWater.rings += 1;
}

/** A small ring at `(x, z)`: a bubble or the rope. */
export function stirBeat(x: number, z: number, strength: number): void {
  magnetWater.x = x;
  magnetWater.z = z;
  magnetWater.beatStrength = strength;
  magnetWater.beats += 1;
}
