import { CELL_METERS } from './chunks.ts';
import { groundHeight } from './ground.ts';

/**
 * The height of the region terrain as its mesh draws it at a world point: the ground height at
 * the four corners of the grid cell, read on the cell's two triangles (split from the corner at
 * larger x and smaller z to the corner at smaller x and larger z, as `surfaceHeight` in
 * `terrain-chunk.ts` reads one chunk). Between two samples the drawn ground is a straight line,
 * a few centimeters off `groundHeight` where the land starts to rise. Every chunk starts on a
 * cell corner, so the cell grid is the same across the world. Pure.
 */
export function drawnGroundHeight(x: number, z: number): number {
  const fx = x / CELL_METERS;
  const fz = z / CELL_METERS;
  const i = Math.floor(fx);
  const j = Math.floor(fz);
  const u = fx - i;
  const v = fz - j;
  const corner = (di: number, dj: number): number =>
    groundHeight((i + di) * CELL_METERS, (j + dj) * CELL_METERS);
  if (u + v <= 1) {
    const h00 = corner(0, 0);
    return h00 + (corner(1, 0) - h00) * u + (corner(0, 1) - h00) * v;
  }
  const h11 = corner(1, 1);
  return h11 + (corner(0, 1) - h11) * (1 - u) + (corner(1, 0) - h11) * (1 - v);
}
