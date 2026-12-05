import { BIOMES, biomeWeights, emptyWeights, type BiomeWeights } from './biomes.ts';
import { CELL_METERS, CHUNK_CELLS, CHUNK_METERS } from './chunks.ts';
import { groundHeight, nearAnyShore } from './ground.ts';
import { shadeGrid } from './ground-shading.ts';
import { patchNoise } from './noise.ts';
import { clamp, smoothstep } from './random.ts';
import { scatterChunk, type ChunkScatter } from './scatter.ts';

/**
 * One terrain chunk as plain arrays: the triangles of its mesh with a smooth normal and a tint
 * at every corner (ADR 0007: smooth shading, the terrain material splats its textures over the
 * tint), the height samples of its heightfield collider, and its scattered props. Building one
 * costs a few milliseconds, so the streamer builds them a few per frame.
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
  /** The smooth normal of the ground at each vertex, as signed bytes (`ground-shading.ts`). */
  readonly normals: Int8Array;
  /**
   * The linear tint of the ground at each vertex as bytes, RGBA: the fourth byte is the soil
   * hint of the banks and beds, read by the terrain material.
   */
  readonly colors: Uint8Array;
  /**
   * The tint and soil hint at every height sample, four bytes each, in the order of `heights`:
   * the grass blades near the camera take their color and footing from it.
   */
  readonly tints: Uint8Array;
  readonly minHeight: number;
  readonly maxHeight: number;
  readonly scatter: ChunkScatter;
}

const TRIANGLES = CHUNK_CELLS * CHUNK_CELLS * 2;
const PATCH_SEED = 0xd27;

/** The buffers of a chunk, to move it from a worker without copying. */
export function transferablesOf(chunk: TerrainChunk): ArrayBuffer[] {
  const views: ArrayBufferView[] = [
    chunk.heights,
    chunk.positions,
    chunk.normals,
    chunk.colors,
    chunk.tints,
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
  // A smooth normal and a tint per height sample, shared by the faces that meet there.
  const shading = shadeGrid(
    originX,
    originZ,
    SAMPLES_PER_SIDE,
    CELL_METERS,
    heights,
    weights,
    dryness,
    wet,
  );
  const normals = new Int8Array(TRIANGLES * 9);
  const colors = new Uint8Array(TRIANGLES * 12);
  let face = 0;

  const writeFace = (a: number, b: number, c: number) => {
    // Corners as grid indices (x index, z index) packed into one number each.
    const ax = Math.floor(a / SAMPLES_PER_SIDE) * CELL_METERS;
    const az = (a % SAMPLES_PER_SIDE) * CELL_METERS;
    const bx = Math.floor(b / SAMPLES_PER_SIDE) * CELL_METERS;
    const bz = (b % SAMPLES_PER_SIDE) * CELL_METERS;
    const cx = Math.floor(c / SAMPLES_PER_SIDE) * CELL_METERS;
    const cz = (c % SAMPLES_PER_SIDE) * CELL_METERS;

    const base = face * 9;
    positions[base] = ax;
    positions[base + 1] = heights[a] ?? 0;
    positions[base + 2] = az;
    positions[base + 3] = bx;
    positions[base + 4] = heights[b] ?? 0;
    positions[base + 5] = bz;
    positions[base + 6] = cx;
    positions[base + 7] = heights[c] ?? 0;
    positions[base + 8] = cz;
    for (const [corner, sample] of [a, b, c].entries()) {
      normals.set(shading.normals.subarray(sample * 3, sample * 3 + 3), base + corner * 3);
      colors.set(shading.tints.subarray(sample * 4, sample * 4 + 4), face * 12 + corner * 4);
    }
    face += 1;
  };

  for (let i = 0; i < CHUNK_CELLS; i += 1) {
    for (let j = 0; j < CHUNK_CELLS; j += 1) {
      const p00 = sampleIndex(i, j);
      const p10 = sampleIndex(i + 1, j);
      const p01 = sampleIndex(i, j + 1);
      const p11 = sampleIndex(i + 1, j + 1);
      // Counter clockwise seen from above, split along p10 to p01 like a Rapier heightfield.
      writeFace(p00, p01, p10);
      writeFace(p10, p01, p11);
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
    tints: shading.tints,
    minHeight,
    maxHeight,
    scatter,
  };
}
