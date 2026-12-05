import { hashUnit } from './random.ts';

/**
 * The macro variation of the ground (presentation only): a small tiling noise texture the
 * terrain material samples at wavelengths of tens of meters, so the repeat of the grass texture
 * never shows at a distance, and lush and dry patches, worn spots, and a few wildflower specks
 * break up the meadows. Four independent channels of smooth value noise, each wrapping
 * seamlessly at the edge of the square, made once on the CPU. Pure.
 */

/** Side of the texture in texels. */
export const MACRO_SIZE = 128;

/** Lattice cells per side of each channel: red and green coarse, blue medium, alpha fine. */
export const MACRO_CELLS: readonly [number, number, number, number] = [4, 6, 12, 32];

const SEEDS = [0x3a1, 0x5c7, 0x8e9, 0xb2d] as const;

function fade(t: number): number {
  return t * t * t * (t * (t * 6 - 15) + 10);
}

/** Value noise in [0, 1) that wraps every `cells` lattice cells. */
export function wrappedNoise(u: number, v: number, cells: number, seed: number): number {
  const x = u * cells;
  const y = v * cells;
  const column = Math.floor(x);
  const row = Math.floor(y);
  const fx = fade(x - column);
  const fy = fade(y - row);
  const wrap = (value: number) => ((value % cells) + cells) % cells;
  const at = (c: number, r: number) => hashUnit(wrap(c), wrap(r), 0, seed);
  const top = at(column, row) + (at(column + 1, row) - at(column, row)) * fx;
  const bottom = at(column, row + 1) + (at(column + 1, row + 1) - at(column, row + 1)) * fx;
  return top + (bottom - top) * fy;
}

/** The texels of the macro texture, RGBA bytes, rows from the top. */
export function macroNoiseData(size: number = MACRO_SIZE): Uint8Array {
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const u = x / size;
      const v = y / size;
      for (let channel = 0; channel < 4; channel += 1) {
        const cells = MACRO_CELLS[channel] ?? 4;
        const seed = SEEDS[channel] ?? 0;
        // Two octaves: the second at twice the cells keeps the wrap.
        const value =
          wrappedNoise(u, v, cells, seed) * 0.7 + wrappedNoise(u, v, cells * 2, seed + 1) * 0.3;
        data[(y * size + x) * 4 + channel] = Math.round(value * 255);
      }
    }
  }
  return data;
}
