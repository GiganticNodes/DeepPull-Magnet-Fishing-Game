import { BIOMES, biomeWeights, emptyWeights } from '../../systems/terrain/biomes.ts';
import { groundHeight } from '../../systems/terrain/ground.ts';
import { GROUND_COLORS } from '../../systems/terrain/palette.ts';
import type { RegionBounds } from '../../systems/world-layout.ts';

/**
 * The land under the maps: one pixel per few meters, colored by the biomes of the terrain and
 * shaded by its hills, lit from the north west like a relief map. Built from the same height
 * and biome functions as the 3D terrain, a few rows at a time so that it never stalls a frame.
 * Pure: the canvas side copies the pixels into an image (`map-art.ts`).
 */

/** Meters per pixel of the land image. The roads and the water are drawn sharp on top. */
export const TERRAIN_METERS_PER_PIXEL = 8;

export interface TerrainRaster {
  readonly bounds: RegionBounds;
  readonly width: number;
  readonly height: number;
  /** RGBA, row by row from `minZ` (north) down, each row from `minX` (west). */
  readonly pixels: Uint8ClampedArray;
}

/** A land image under construction. `step` works for about `budgetMs` and reports when done. */
export interface TerrainJob {
  readonly raster: TerrainRaster;
  /** Works on the image until the budget is spent. True once the image is complete. */
  readonly step: (budgetMs: number) => boolean;
}

/** The light of the relief: from the north west and well above. */
const LIGHT = (() => {
  const x = -1;
  const y = 1.7;
  const z = -1;
  const length = Math.hypot(x, y, z);
  return { x: x / length, y: y / length, z: z / length };
})();
/** How bright flat land is, and how much the relief adds or takes. */
const FLAT_BRIGHTNESS = 0.8;
const RELIEF = 1.15;
/** Slopes from this gradient on show bare soil, fully from the second. */
const SOIL_SLOPE: readonly [number, number] = [0.18, 0.55];

function channel(hex: number, shift: number): number {
  return (hex >> shift) & 0xff;
}

/** The ground colors of the biomes as sRGB channels, in the order of `BIOMES`. */
const GRASS = BIOMES.map((biome) => {
  const hex = GROUND_COLORS[biome].grass;
  return [channel(hex, 16), channel(hex, 8), channel(hex, 0)] as const;
});
const SOIL = BIOMES.map((biome) => {
  const hex = GROUND_COLORS[biome].dirt;
  return [channel(hex, 16), channel(hex, 8), channel(hex, 0)] as const;
});

function smoothstep(edge0: number, edge1: number, value: number): number {
  const t = Math.min(1, Math.max(0, (value - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

/**
 * Starts a land image of `bounds`. The heights come first, then the colors, which need the
 * heights around each pixel for the relief.
 *
 * @param now The clock the budget is measured with; tests pass their own.
 */
export function createTerrainJob(
  bounds: RegionBounds,
  metersPerPixel: number = TERRAIN_METERS_PER_PIXEL,
  now: () => number = () => performance.now(),
): TerrainJob {
  const width = Math.max(2, Math.ceil((bounds.maxX - bounds.minX) / metersPerPixel));
  const height = Math.max(2, Math.ceil((bounds.maxZ - bounds.minZ) / metersPerPixel));
  const heights = new Float32Array(width * height);
  const pixels = new Uint8ClampedArray(width * height * 4);
  const weights = emptyWeights();
  let heightRow = 0;
  let colorRow = 0;

  const xOf = (column: number): number => bounds.minX + (column + 0.5) * metersPerPixel;
  const zOf = (row: number): number => bounds.minZ + (row + 0.5) * metersPerPixel;
  const heightAt = (column: number, row: number): number =>
    heights[
      Math.min(height - 1, Math.max(0, row)) * width + Math.min(width - 1, Math.max(0, column))
    ] ?? 0;

  const colorRowAt = (row: number): void => {
    const z = zOf(row);
    for (let column = 0; column < width; column += 1) {
      const x = xOf(column);
      biomeWeights(x, z, weights);
      let r = 0;
      let g = 0;
      let b = 0;
      let sr = 0;
      let sg = 0;
      let sb = 0;
      for (let index = 0; index < weights.length; index += 1) {
        const weight = weights[index] ?? 0;
        const grass = GRASS[index];
        const soil = SOIL[index];
        if (weight === 0 || grass === undefined || soil === undefined) continue;
        r += grass[0] * weight;
        g += grass[1] * weight;
        b += grass[2] * weight;
        sr += soil[0] * weight;
        sg += soil[1] * weight;
        sb += soil[2] * weight;
      }
      const gx = (heightAt(column + 1, row) - heightAt(column - 1, row)) / (2 * metersPerPixel);
      const gz = (heightAt(column, row + 1) - heightAt(column, row - 1)) / (2 * metersPerPixel);
      const soilShare = smoothstep(SOIL_SLOPE[0], SOIL_SLOPE[1], Math.hypot(gx, gz));
      r += (sr - r) * soilShare;
      g += (sg - g) * soilShare;
      b += (sb - b) * soilShare;
      // The normal of the ground is (-gx, 1, -gz), scaled to unit length.
      const normalLength = Math.hypot(gx, 1, gz);
      const lit = (-gx * LIGHT.x + LIGHT.y - gz * LIGHT.z) / normalLength;
      const brightness = FLAT_BRIGHTNESS + (lit - LIGHT.y) * RELIEF;
      const offset = (row * width + column) * 4;
      pixels[offset] = r * brightness;
      pixels[offset + 1] = g * brightness;
      pixels[offset + 2] = b * brightness;
      pixels[offset + 3] = 255;
    }
  };

  const step = (budgetMs: number): boolean => {
    const until = now() + budgetMs;
    while (heightRow < height) {
      const z = zOf(heightRow);
      for (let column = 0; column < width; column += 1) {
        heights[heightRow * width + column] = groundHeight(xOf(column), z);
      }
      heightRow += 1;
      if (now() >= until) return false;
    }
    while (colorRow < height) {
      colorRowAt(colorRow);
      colorRow += 1;
      if (now() >= until) return colorRow >= height;
    }
    return true;
  };

  return { raster: { bounds, width, height, pixels }, step };
}
