import { WATER_LEVEL } from '../world-layout.ts';
import { BIOMES } from './biomes.ts';
import { linearOf, mixInto, type MutableRgb, type Rgb } from './colors.ts';
import { groundHeight, shoreAt } from './ground.ts';
import {
  CREEK_COLORS,
  GROUND_COLORS,
  LAKEBED_COLORS,
  SHORE_COLORS,
  type GroundColors,
} from './palette.ts';
import { clamp, smoothstep } from './random.ts';

/**
 * How the ground of a terrain chunk is shaded (ADR 0007 points 2 and 8): a smooth normal and a
 * tint at every height sample, so the hills read as one continuous surface instead of facets,
 * and the share of each ground layer (grass, soil, rock) by slope, height, and the banks of the
 * water. The terrain material (`scenes/world/terrain-material.ts`) splats its tiling textures by
 * the same rules (`LAYER_GLSL` mirrors `layerWeights`), and the grass blades near the camera
 * (`grass-layer.ts`) take their color and their footing from the same tints. Pure and
 * deterministic; it runs in the terrain worker.
 */

/** Slope (one minus the up component of the normal) where soil starts and is full. */
export const SOIL_SLOPE: readonly [number, number] = [0.1, 0.28];
/** Slope where bare rock starts and is full. */
export const ROCK_SLOPE: readonly [number, number] = [0.34, 0.55];
/** Height where the high ground starts and is fully exposed: the rim mountains. */
export const HIGH_GROUND: readonly [number, number] = [34, 64];
/** On the high ground, rock shows from this slope, far gentler than in the valleys. */
export const HIGH_ROCK_SLOPE: readonly [number, number] = [0.08, 0.26];

/** The shares of the three ground layers at a point: they sum to 1. */
export interface LayerWeights {
  readonly grass: number;
  readonly soil: number;
  readonly rock: number;
}

/**
 * The layers of the ground for a slope, a height, and a soil hint (0 to 1: the banks of the
 * lakes and the creek, from `groundTint`). Steep ground is soil, steeper ground rock; on the
 * high ground of the rim rock already shows on gentle slopes.
 */
export function layerWeights(slope: number, height: number, soilHint: number): LayerWeights {
  const high = smoothstep(HIGH_GROUND[0], HIGH_GROUND[1], height);
  const rock = Math.max(
    smoothstep(ROCK_SLOPE[0], ROCK_SLOPE[1], slope),
    high * smoothstep(HIGH_ROCK_SLOPE[0], HIGH_ROCK_SLOPE[1], slope),
  );
  const soil = Math.max(smoothstep(SOIL_SLOPE[0], SOIL_SLOPE[1], slope), clamp(soilHint, 0, 1));
  const soilShare = soil * (1 - rock);
  return { grass: Math.max(0, 1 - soilShare - rock), soil: soilShare, rock };
}

/** The same rules in GLSL, for the terrain material. Keep in step with `layerWeights`. */
export const LAYER_GLSL = /* glsl */ `
vec3 groundLayers(float slope, float height, float soilHint) {
  float high = smoothstep(${HIGH_GROUND[0].toFixed(2)}, ${HIGH_GROUND[1].toFixed(2)}, height);
  float rock = max(
    smoothstep(${ROCK_SLOPE[0].toFixed(3)}, ${ROCK_SLOPE[1].toFixed(3)}, slope),
    high * smoothstep(${HIGH_ROCK_SLOPE[0].toFixed(3)}, ${HIGH_ROCK_SLOPE[1].toFixed(3)}, slope));
  float soil = max(smoothstep(${SOIL_SLOPE[0].toFixed(3)}, ${SOIL_SLOPE[1].toFixed(3)}, slope), clamp(soilHint, 0.0, 1.0));
  float soilShare = soil * (1.0 - rock);
  return vec3(1.0 - soilShare - rock, soilShare, rock);
}
`;

/** The linear colors of each biome, in the order of `BIOMES`. */
const BIOME_COLORS: readonly { grass: Rgb; dry: Rgb; dirt: Rgb; rock: Rgb }[] = BIOMES.map(
  (biome) => {
    const colors: GroundColors = GROUND_COLORS[biome];
    return {
      grass: linearOf(colors.grass),
      dry: linearOf(colors.dry),
      dirt: linearOf(colors.dirt),
      rock: linearOf(colors.rock),
    };
  },
);
const SHORE_LINEAR = SHORE_COLORS.map(linearOf);
const BED_LINEAR = LAKEBED_COLORS.map(linearOf);
const CREEK_BANK = linearOf(CREEK_COLORS.bank);
const CREEK_BED = linearOf(CREEK_COLORS.bed);
const HIGH_DRY = linearOf(GROUND_COLORS.country.dry);

// Scratch colors of the tinting: one chunk is shaded at a time.
const TINT: MutableRgb = [0, 0, 0];
const PART: MutableRgb = [0, 0, 0];
const MIX: MutableRgb = [0, 0, 0];

/** The tint of the ground for a mix of biomes, a slope, and a dryness, into `TINT`. */
function biomeTint(weights: ArrayLike<number>, slope: number, dryness: number): MutableRgb {
  const steep = smoothstep(SOIL_SLOPE[0], SOIL_SLOPE[1], slope);
  const rocky = smoothstep(ROCK_SLOPE[0], ROCK_SLOPE[1], slope);
  TINT[0] = 0;
  TINT[1] = 0;
  TINT[2] = 0;
  for (let index = 0; index < BIOME_COLORS.length; index += 1) {
    const weight = weights[index] ?? 0;
    const colors = BIOME_COLORS[index];
    if (weight <= 0 || colors === undefined) continue;
    mixInto(PART, colors.grass, colors.dry, dryness);
    mixInto(MIX, PART, colors.dirt, steep);
    mixInto(PART, MIX, colors.rock, rocky);
    TINT[0] += PART[0] * weight;
    TINT[1] += PART[1] * weight;
    TINT[2] += PART[2] * weight;
  }
  return TINT;
}

/**
 * Bank and bed colors near a lake or in the creek, over the tint in `TINT`. Returns the soil
 * hint there: 1 on a bank or a bed, 0 on the open land.
 */
function waterTint(x: number, z: number, height: number): number {
  const shore = shoreAt(x, z);
  if (shore !== undefined) {
    const lakeIndex = shore.lakeId - 1;
    const bank = SHORE_LINEAR[lakeIndex] ?? CREEK_BANK;
    const bed = BED_LINEAR[lakeIndex] ?? CREEK_BED;
    const onBank = 1 - smoothstep(2.5, 6.5, shore.outside);
    mixInto(TINT, TINT, bank, onBank);
    const underwater = smoothstep(0, 1.4, WATER_LEVEL - height);
    mixInto(TINT, TINT, bed, underwater);
    return Math.max(onBank, underwater);
  }
  if (height < -0.2) {
    const bank = smoothstep(-0.2, -1, height);
    mixInto(TINT, TINT, CREEK_BANK, bank);
    mixInto(TINT, TINT, CREEK_BED, smoothstep(-1.8, -2.6, height));
    return bank;
  }
  return 0;
}

/** What `shadeGrid` gives for every height sample of a chunk. */
export interface GridShading {
  /** A smooth unit normal per sample, as signed bytes (x, y, z). */
  readonly normals: Int8Array;
  /** A linear tint per sample as bytes (r, g, b), and the soil hint in the fourth byte. */
  readonly tints: Uint8Array;
}

/**
 * The smooth normal and the tint at every height sample of a grid: `side` samples per side,
 * `spacing` meters apart, from `(originX, originZ)`, heights column-major
 * (`zIndex + xIndex * side`). Normals come from central differences of the ground, reading
 * `groundHeight` one sample past the edge, so neighboring chunks agree on their shared edge
 * and no seam shows in the light.
 *
 * @param weights Biome weights per sample, `BIOMES.length` each.
 * @param dryness Dry grass patches per sample, 0 to 1.
 * @param wet Whether the grid may hold banks or beds (near a lake, or ground below the flat).
 */
export function shadeGrid(
  originX: number,
  originZ: number,
  side: number,
  spacing: number,
  heights: Float32Array,
  weights: Float32Array,
  dryness: Float32Array,
  wet: boolean,
): GridShading {
  const samples = side * side;
  const normals = new Int8Array(samples * 3);
  const tints = new Uint8Array(samples * 4);
  const heightAt = (i: number, j: number): number => {
    if (i >= 0 && i < side && j >= 0 && j < side) return heights[j + i * side] ?? 0;
    return groundHeight(originX + i * spacing, originZ + j * spacing);
  };
  for (let i = 0; i < side; i += 1) {
    for (let j = 0; j < side; j += 1) {
      const index = j + i * side;
      const height = heights[index] ?? 0;
      const slopeX = (heightAt(i + 1, j) - heightAt(i - 1, j)) / (2 * spacing);
      const slopeZ = (heightAt(i, j + 1) - heightAt(i, j - 1)) / (2 * spacing);
      const length = Math.hypot(slopeX, 1, slopeZ);
      const nx = -slopeX / length;
      const ny = 1 / length;
      const nz = -slopeZ / length;
      normals[index * 3] = Math.round(nx * 127);
      normals[index * 3 + 1] = Math.round(ny * 127);
      normals[index * 3 + 2] = Math.round(nz * 127);

      const x = originX + i * spacing;
      const z = originZ + j * spacing;
      biomeTint(
        weights.subarray(index * BIOMES.length, (index + 1) * BIOMES.length),
        1 - ny,
        dryness[index] ?? 0,
      );
      // High ground dries out a little.
      mixInto(TINT, TINT, HIGH_DRY, smoothstep(12, 30, height) * 0.3);
      const soil = wet ? waterTint(x, z, height) : 0;
      tints[index * 4] = Math.round(clamp(TINT[0], 0, 1) * 255);
      tints[index * 4 + 1] = Math.round(clamp(TINT[1], 0, 1) * 255);
      tints[index * 4 + 2] = Math.round(clamp(TINT[2], 0, 1) * 255);
      tints[index * 4 + 3] = Math.round(clamp(soil, 0, 1) * 255);
    }
  }
  return { normals, tints };
}
