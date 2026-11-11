import { WATER_LEVEL } from '../world-layout.ts';
import { BIOMES, biomeWeights, emptyWeights, type BiomeWeights } from './biomes.ts';
import { CELL_METERS, CHUNK_CELLS, CHUNK_METERS } from './chunks.ts';
import { linearOf, mixInto, type MutableRgb, type Rgb } from './colors.ts';
import { groundHeight, nearAnyShore, shoreAt } from './ground.ts';
import { patchNoise } from './noise.ts';
import {
  CREEK_COLORS,
  GROUND_COLORS,
  LAKEBED_COLORS,
  SHORE_COLORS,
  type GroundColors,
} from './palette.ts';
import { clamp, hashUnit, smoothstep } from './random.ts';
import { scatterChunk, type ChunkScatter } from './scatter.ts';

/**
 * One terrain chunk as plain arrays: the triangles of its mesh with a flat color per face (low
 * poly, PRD 15.1), the height samples of its heightfield collider, and its scattered props.
 * Building one costs a few milliseconds, so the streamer builds them a few per frame.
 */

/** Height samples per side of a chunk. */
export const SAMPLES_PER_SIDE = CHUNK_CELLS + 1;

export interface TerrainChunk {
  readonly column: number;
  readonly row: number;
  /** World position of the chunk's corner with the smallest x and z. */
  readonly originX: number;
  readonly originZ: number;
  /**
   * Ground heights at the `SAMPLES_PER_SIDE` squared grid points, column-major the way a Rapier
   * heightfield takes them: index `zIndex + xIndex * SAMPLES_PER_SIDE`.
   */
  readonly heights: Float32Array;
  /** Triangles, three vertices each, relative to the origin, with y up. */
  readonly positions: Float32Array;
  /** One flat normal per face, repeated on its three vertices, as signed bytes. */
  readonly normals: Int8Array;
  /** One linear color per face, repeated on its three vertices, as bytes. */
  readonly colors: Uint8Array;
  readonly minHeight: number;
  readonly maxHeight: number;
  readonly scatter: ChunkScatter;
}

const TRIANGLES = CHUNK_CELLS * CHUNK_CELLS * 2;
const PATCH_SEED = 0xd27;
const SHADE_SEED = 0x7ace;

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
const HIGH_GROUND = linearOf(GROUND_COLORS.country.dry);

/** The buffers of a chunk, to move it from a worker without copying. */
export function transferablesOf(chunk: TerrainChunk): ArrayBuffer[] {
  const views: ArrayBufferView[] = [
    chunk.heights,
    chunk.positions,
    chunk.normals,
    chunk.colors,
    ...Object.values(chunk.scatter),
  ];
  const buffers: ArrayBuffer[] = [];
  for (const view of views) {
    const { buffer } = view;
    if (buffer instanceof ArrayBuffer && !buffers.includes(buffer)) buffers.push(buffer);
  }
  return buffers;
}

/** Index of a grid point in the column-major heights. */
export function sampleIndex(xIndex: number, zIndex: number): number {
  return zIndex + xIndex * SAMPLES_PER_SIDE;
}

/**
 * Height of a chunk's surface at a point relative to its origin, on the same two triangles
 * per cell that the mesh and the Rapier heightfield use (split from the cell's corner at
 * larger x and smaller z to the corner at smaller x and larger z).
 */
export function surfaceHeight(heights: Float32Array, localX: number, localZ: number): number {
  const fx = clamp(localX / CELL_METERS, 0, CHUNK_CELLS - 1e-9);
  const fz = clamp(localZ / CELL_METERS, 0, CHUNK_CELLS - 1e-9);
  const i = Math.floor(fx);
  const j = Math.floor(fz);
  const u = fx - i;
  const v = fz - j;
  const h00 = heights[sampleIndex(i, j)] ?? 0;
  const h10 = heights[sampleIndex(i + 1, j)] ?? 0;
  const h01 = heights[sampleIndex(i, j + 1)] ?? 0;
  const h11 = heights[sampleIndex(i + 1, j + 1)] ?? 0;
  if (u + v <= 1) return h00 + (h10 - h00) * u + (h01 - h00) * v;
  return h11 + (h01 - h11) * (1 - u) + (h10 - h11) * (1 - v);
}

// Scratch values of the face coloring: one chunk builds at a time.
const FACE: MutableRgb = [0, 0, 0];
const PART: MutableRgb = [0, 0, 0];
const MIX: MutableRgb = [0, 0, 0];

/** The color of the ground for a mix of biomes, a slope, and a dryness, into `FACE`. */
function groundColor(weights: ArrayLike<number>, slope: number, dryness: number): MutableRgb {
  const steep = smoothstep(0.1, 0.28, slope);
  const rocky = smoothstep(0.34, 0.55, slope);
  FACE[0] = 0;
  FACE[1] = 0;
  FACE[2] = 0;
  for (let index = 0; index < BIOME_COLORS.length; index += 1) {
    const weight = weights[index] ?? 0;
    const colors = BIOME_COLORS[index];
    if (weight <= 0 || colors === undefined) continue;
    mixInto(PART, colors.grass, colors.dry, dryness);
    mixInto(MIX, PART, colors.dirt, steep);
    mixInto(PART, MIX, colors.rock, rocky);
    FACE[0] += PART[0] * weight;
    FACE[1] += PART[1] * weight;
    FACE[2] += PART[2] * weight;
  }
  return FACE;
}

/** Bank and bed colors near a lake or in the creek, over the ground color in `FACE`. */
function waterColor(x: number, z: number, height: number): void {
  const shore = shoreAt(x, z);
  if (shore !== undefined) {
    const lakeIndex = shore.lakeId - 1;
    const bank = SHORE_LINEAR[lakeIndex] ?? CREEK_BANK;
    const bed = BED_LINEAR[lakeIndex] ?? CREEK_BED;
    const onBank = 1 - smoothstep(2.5, 6.5, shore.outside);
    mixInto(FACE, FACE, bank, onBank);
    const underwater = smoothstep(0, 1.4, WATER_LEVEL - height);
    mixInto(FACE, FACE, bed, underwater);
    return;
  }
  if (height < -0.2) {
    mixInto(FACE, FACE, CREEK_BANK, smoothstep(-0.2, -1, height));
    mixInto(FACE, FACE, CREEK_BED, smoothstep(-1.8, -2.6, height));
  }
}

/**
 * Only the heights of a chunk, for its collider: a fraction of the cost of the whole chunk,
 * so the ground under the camera can collide before the full chunk arrives.
 */
export function buildChunkHeights(column: number, row: number): Float32Array {
  const originX = column * CHUNK_METERS;
  const originZ = row * CHUNK_METERS;
  const heights = new Float32Array(SAMPLES_PER_SIDE * SAMPLES_PER_SIDE);
  for (let i = 0; i < SAMPLES_PER_SIDE; i += 1) {
    for (let j = 0; j < SAMPLES_PER_SIDE; j += 1) {
      heights[sampleIndex(i, j)] = groundHeight(
        originX + i * CELL_METERS,
        originZ + j * CELL_METERS,
      );
    }
  }
  return heights;
}

/**
 * Builds a chunk: heights from `groundHeight`, two triangles per cell, a color per face from
 * the biomes, the slope, and the water, and the props scattered on it.
 */
export function buildTerrainChunk(column: number, row: number): TerrainChunk {
  const originX = column * CHUNK_METERS;
  const originZ = row * CHUNK_METERS;
  const samples = SAMPLES_PER_SIDE * SAMPLES_PER_SIDE;
  const heights = new Float32Array(samples);
  const weights = new Float32Array(samples * BIOMES.length);
  const dryness = new Float32Array(samples);
  const scratch: BiomeWeights = emptyWeights();
  let minHeight = Infinity;
  let maxHeight = -Infinity;
  for (let i = 0; i < SAMPLES_PER_SIDE; i += 1) {
    const x = originX + i * CELL_METERS;
    for (let j = 0; j < SAMPLES_PER_SIDE; j += 1) {
      const z = originZ + j * CELL_METERS;
      const index = sampleIndex(i, j);
      const height = groundHeight(x, z);
      heights[index] = height;
      minHeight = Math.min(minHeight, height);
      maxHeight = Math.max(maxHeight, height);
      biomeWeights(x, z, scratch);
      weights.set(scratch, index * BIOMES.length);
      dryness[index] = smoothstep(0.5, 0.78, patchNoise(x, z, 70, PATCH_SEED));
    }
  }

  // Only chunks near a lake or with ground below the flat level need the water colors.
  const wet =
    minHeight < -0.2 ||
    nearAnyShore(originX, originZ, originX + CHUNK_METERS, originZ + CHUNK_METERS);
  const positions = new Float32Array(TRIANGLES * 9);
  const normals = new Int8Array(TRIANGLES * 9);
  const colors = new Uint8Array(TRIANGLES * 9);
  const faceWeights = new Float32Array(BIOMES.length);
  let face = 0;

  const writeFace = (a: number, b: number, c: number, ai: number, bi: number, ci: number) => {
    // Corners as grid indices (x index, z index) packed into one number each.
    const ax = Math.floor(a / SAMPLES_PER_SIDE) * CELL_METERS;
    const az = (a % SAMPLES_PER_SIDE) * CELL_METERS;
    const bx = Math.floor(b / SAMPLES_PER_SIDE) * CELL_METERS;
    const bz = (b % SAMPLES_PER_SIDE) * CELL_METERS;
    const cx = Math.floor(c / SAMPLES_PER_SIDE) * CELL_METERS;
    const cz = (c % SAMPLES_PER_SIDE) * CELL_METERS;
    const ay = heights[a] ?? 0;
    const by = heights[b] ?? 0;
    const cy = heights[c] ?? 0;
    // Face normal: (b - a) x (c - a), pointing up for the winding used here.
    const e1x = bx - ax;
    const e1y = by - ay;
    const e1z = bz - az;
    const e2x = cx - ax;
    const e2y = cy - ay;
    const e2z = cz - az;
    let nx = e1y * e2z - e1z * e2y;
    let ny = e1z * e2x - e1x * e2z;
    let nz = e1x * e2y - e1y * e2x;
    const length = Math.hypot(nx, ny, nz) || 1;
    nx /= length;
    ny /= length;
    nz /= length;

    for (let k = 0; k < BIOMES.length; k += 1) {
      faceWeights[k] =
        ((weights[ai + k] ?? 0) + (weights[bi + k] ?? 0) + (weights[ci + k] ?? 0)) / 3;
    }
    const dry = ((dryness[a] ?? 0) + (dryness[b] ?? 0) + (dryness[c] ?? 0)) / 3;
    const centerX = originX + (ax + bx + cx) / 3;
    const centerZ = originZ + (az + bz + cz) / 3;
    const centerY = (ay + by + cy) / 3;
    groundColor(faceWeights, 1 - ny, dry);
    // High ground dries out a little.
    mixInto(FACE, FACE, HIGH_GROUND, smoothstep(12, 30, centerY) * 0.3);
    if (wet) waterColor(centerX, centerZ, centerY);
    const shade = 0.93 + 0.12 * hashUnit(column, row, face, SHADE_SEED);

    const base = face * 9;
    positions[base] = ax;
    positions[base + 1] = ay;
    positions[base + 2] = az;
    positions[base + 3] = bx;
    positions[base + 4] = by;
    positions[base + 5] = bz;
    positions[base + 6] = cx;
    positions[base + 7] = cy;
    positions[base + 8] = cz;
    const normalX = Math.round(nx * 127);
    const normalY = Math.round(ny * 127);
    const normalZ = Math.round(nz * 127);
    const red = Math.round(clamp(FACE[0] * shade, 0, 1) * 255);
    const green = Math.round(clamp(FACE[1] * shade, 0, 1) * 255);
    const blue = Math.round(clamp(FACE[2] * shade, 0, 1) * 255);
    for (let offset = base; offset < base + 9; offset += 3) {
      normals[offset] = normalX;
      normals[offset + 1] = normalY;
      normals[offset + 2] = normalZ;
      colors[offset] = red;
      colors[offset + 1] = green;
      colors[offset + 2] = blue;
    }
    face += 1;
  };

  for (let i = 0; i < CHUNK_CELLS; i += 1) {
    for (let j = 0; j < CHUNK_CELLS; j += 1) {
      const p00 = sampleIndex(i, j);
      const p10 = sampleIndex(i + 1, j);
      const p01 = sampleIndex(i, j + 1);
      const p11 = sampleIndex(i + 1, j + 1);
      const w00 = p00 * BIOMES.length;
      const w10 = p10 * BIOMES.length;
      const w01 = p01 * BIOMES.length;
      const w11 = p11 * BIOMES.length;
      // Counter clockwise seen from above, split along p10 to p01 like a Rapier heightfield.
      writeFace(p00, p01, p10, w00, w01, w10);
      writeFace(p10, p01, p11, w10, w01, w11);
    }
  }

  const scatter = scatterChunk(column, row, (x, z) =>
    surfaceHeight(heights, x - originX, z - originZ),
  );
  return {
    column,
    row,
    originX,
    originZ,
    heights,
    positions,
    normals,
    colors,
    minHeight,
    maxHeight,
    scatter,
  };
}
