import { hashUnit, lerp } from './random.ts';

/**
 * Smooth noise for the scenery: groves of trees, dry patches of grass, the mountains at the
 * edge of the land, and the wobble of biome borders. Pure and deterministic.
 */

function fade(t: number): number {
  return t * t * t * (t * (t * 6 - 15) + 10);
}

/** Smooth value noise in [0, 1) with one lattice point per unit. */
export function valueNoise(x: number, z: number, seed: number): number {
  const column = Math.floor(x);
  const row = Math.floor(z);
  const u = fade(x - column);
  const v = fade(z - row);
  const top = lerp(hashUnit(column, row, 0, seed), hashUnit(column + 1, row, 0, seed), u);
  const bottom = lerp(
    hashUnit(column, row + 1, 0, seed),
    hashUnit(column + 1, row + 1, 0, seed),
    u,
  );
  return lerp(top, bottom, v);
}

/**
 * Two octaves of value noise at a wavelength in meters, in [0, 1). Enough for patches and
 * clusters; the hills themselves come from `terrainHeight`.
 */
export function patchNoise(x: number, z: number, wavelength: number, seed: number): number {
  const coarse = valueNoise(x / wavelength, z / wavelength, seed);
  const fine = valueNoise((x * 2.3) / wavelength, (z * 2.3) / wavelength, seed + 1);
  return coarse * 0.7 + fine * 0.3;
}
