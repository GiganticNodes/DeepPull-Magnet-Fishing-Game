import type { Quality } from '../quality.ts';
import { insideConvex, roadsideLots, type LotPaving } from '../placement/roadside-lots.ts';
import { areaAt, nearChannel, roadEdgeDistance } from '../world-layout.ts';
import { CELL_METERS as TERRAIN_CELL, CHUNK_CELLS, CHUNK_METERS } from './chunks.ts';
import { HIGH_GROUND } from './ground-shading.ts';
import { clamp, createRandom, hashUnit, smoothstep } from './random.ts';
import { sampleIndex, surfaceHeight, type TerrainChunk } from './terrain-chunk.ts';

/**
 * The grass blades near the camera (ADR 0007 point 8, presentation only): clumps of blades on
 * the open ground within a radius of the camera that follows the graphics preset, thinning with
 * distance so the ground has volume close by and the textured ground carries it farther out.
 * Clumps never grow on roads, lot paving, buildings, in Town, in the channels, under water, on
 * the banks and beds, or on bare steep ground; near a road edge or a paving strip they get
 * shorter, so the verge flattens instead of ending in a wall. Everything here is pure and
 * deterministic: the same tile always holds the same clumps.
 */

export interface GrassPreset {
  /** Meters around the camera that hold blades; 0 turns the blades off. */
  readonly radius: number;
  /** Clumps per square meter next to the camera. */
  readonly density: number;
  /** The most clumps drawn in a frame, over every tile: the triangle budget of the layer. */
  readonly maxClumps: number;
}

/**
 * The blades per preset. Low draws none (the textured ground alone). The caps hold the layer's
 * triangles (`GRASS_CLUMP_TRIANGLES` per clump) at about 54 k on medium and 165 k on high,
 * within the PRD 19 budgets on top of the busiest spots.
 */
export const GRASS_PRESETS: Readonly<Record<Quality, GrassPreset>> = {
  low: { radius: 0, density: 0, maxClumps: 0 },
  medium: { radius: 26, density: 4.5, maxClumps: 3_600 },
  high: { radius: 42, density: 7, maxClumps: 11_000 },
};

/** Blades per clump, and triangles per blade (two segments and a tip). */
export const GRASS_BLADES = 5;
export const GRASS_BLADE_TRIANGLES = 3;
export const GRASS_CLUMP_TRIANGLES = GRASS_BLADES * GRASS_BLADE_TRIANGLES;

/** Side of a grass tile: one draw call each, an exact divisor of a terrain chunk. */
export const GRASS_TILE_METERS = 16;

/** The share of the radius drawn at full density; past it the clumps thin out. */
export const FULL_SHARE = 0.3;
/** The share of the clumps still drawn at the edge of the radius. */
export const EDGE_DENSITY = 0.12;

/**
 * The share of a tile's clumps drawn at a distance from the camera: all of them near the
 * camera, thinning to `EDGE_DENSITY` at the edge of the radius, none past it. The shader fades
 * each clump by the same rule (`GRASS_SHARE_GLSL`), so clumps shrink away instead of popping.
 */
export function grassShare(distance: number, radius: number): number {
  if (radius <= 0 || distance >= radius) return 0;
  const t = smoothstep(radius * FULL_SHARE, radius, distance);
  return 1 - (1 - EDGE_DENSITY) * t;
}

/** `grassShare` in GLSL; `fade` is (radius * FULL_SHARE, radius, EDGE_DENSITY). */
export const GRASS_SHARE_GLSL = /* glsl */ `
float grassShare(float distance, vec3 fade) {
  if (fade.y <= 0.0 || distance >= fade.y) return 0.0;
  float t = smoothstep(fade.x, fade.y, distance);
  return 1.0 - (1.0 - fade.z) * t;
}
`;

/** What the ground under a point says, from the terrain chunk that holds it. */
export interface GroundSample {
  readonly height: number;
  /** One minus the up component of the ground's normal. */
  readonly slope: number;
  /** The soil hint of the banks and beds, 0 to 1 (`ground-shading.ts`). */
  readonly soil: number;
}

/** Ground lower than this is the creek bed or a lake: no blades. */
const WET_GROUND = -0.3;
/** Blades stand this far back from a road edge, and reach full height this far. */
export const ROAD_KEEP: readonly [number, number] = [0.2, 1.1];
/** The same for the edge of a paving strip or a building. */
export const PAVING_KEEP: readonly [number, number] = [0.1, 0.6];

/** The paving strips and buildings of the roadside lots, in cells, built once. */
interface Footprint {
  readonly minX: number;
  readonly maxX: number;
  readonly minZ: number;
  readonly maxZ: number;
  /** Distance from a point to the footprint's edge: negative inside. */
  readonly distance: (x: number, z: number) => number;
}

const CELL_METERS = 16;
let footprintCells: Map<number, Footprint[]> | undefined;

function cellKey(column: number, row: number): number {
  return (column + 4096) * 8192 + (row + 4096);
}

function stripFootprint(strip: LotPaving): Footprint {
  const forwardX = Math.sin(strip.heading);
  const forwardZ = Math.cos(strip.heading);
  const halfWidth = strip.width / 2;
  const halfLength = strip.length / 2;
  const reach = Math.hypot(halfWidth, halfLength);
  return {
    minX: strip.x - reach,
    maxX: strip.x + reach,
    minZ: strip.z - reach,
    maxZ: strip.z + reach,
    distance: (x, z) => {
      const dx = x - strip.x;
      const dz = z - strip.z;
      const along = Math.abs(dx * forwardX + dz * forwardZ) - halfLength;
      const across = Math.abs(dx * forwardZ - dz * forwardX) - halfWidth;
      const outside = Math.hypot(Math.max(along, 0), Math.max(across, 0));
      return outside > 0 ? outside : Math.max(along, across);
    },
  };
}

function outlineFootprint(outline: readonly { x: number; z: number }[]): Footprint {
  const xs = outline.map((point) => point.x);
  const zs = outline.map((point) => point.z);
  return {
    minX: Math.min(...xs),
    maxX: Math.max(...xs),
    minZ: Math.min(...zs),
    maxZ: Math.max(...zs),
    distance: (x, z) => {
      let nearest = Infinity;
      for (let index = 0; index < outline.length; index += 1) {
        const a = outline[index];
        const b = outline[(index + 1) % outline.length];
        if (a === undefined || b === undefined) continue;
        const ex = b.x - a.x;
        const ez = b.z - a.z;
        const length = ex * ex + ez * ez;
        const t =
          length === 0 ? 0 : Math.min(1, Math.max(0, ((x - a.x) * ex + (z - a.z) * ez) / length));
        nearest = Math.min(nearest, Math.hypot(a.x + ex * t - x, a.z + ez * t - z));
      }
      return insideConvex(outline, x, z) ? -nearest : nearest;
    },
  };
}

function footprints(): Map<number, Footprint[]> {
  if (footprintCells !== undefined) return footprintCells;
  const cells = new Map<number, Footprint[]>();
  const add = (footprint: Footprint) => {
    const margin = PAVING_KEEP[1];
    for (
      let column = Math.floor((footprint.minX - margin) / CELL_METERS);
      column <= Math.floor((footprint.maxX + margin) / CELL_METERS);
      column += 1
    ) {
      for (
        let row = Math.floor((footprint.minZ - margin) / CELL_METERS);
        row <= Math.floor((footprint.maxZ + margin) / CELL_METERS);
        row += 1
      ) {
        const key = cellKey(column, row);
        const list = cells.get(key) ?? [];
        list.push(footprint);
        cells.set(key, list);
      }
    }
  };
  for (const lot of roadsideLots()) {
    for (const strip of lot.paving) add(stripFootprint(strip));
    add(outlineFootprint(lot.building.outline));
  }
  footprintCells = cells;
  return cells;
}

/** Distance from a point to the nearest lot paving strip or building, capped at the keep. */
export function pavingDistance(x: number, z: number): number {
  const list = footprints().get(cellKey(Math.floor(x / CELL_METERS), Math.floor(z / CELL_METERS)));
  let nearest = PAVING_KEEP[1];
  if (list === undefined) return nearest;
  for (const footprint of list) {
    if (
      x < footprint.minX - nearest ||
      x > footprint.maxX + nearest ||
      z < footprint.minZ - nearest ||
      z > footprint.maxZ + nearest
    ) {
      continue;
    }
    nearest = Math.min(nearest, footprint.distance(x, z));
  }
  return nearest;
}

/**
 * How tall the grass grows at a point, 0 (none) to 1 (full): nothing in Town, on roads, in the
 * channels, on lot paving or buildings, in the water, on the banks and beds, or on bare steep
 * ground; shorter toward a road or paving edge, on soil, and on the high ground of the rim.
 */
export function grassCover(x: number, z: number, ground: GroundSample): number {
  if (ground.height < WET_GROUND) return 0;
  if (ground.slope > 0.42) return 0;
  let cover = (1 - smoothstep(0.3, 0.7, ground.soil)) * (1 - smoothstep(0.22, 0.42, ground.slope));
  cover *= 1 - 0.8 * smoothstep(HIGH_GROUND[0] + 6, HIGH_GROUND[1], ground.height);
  if (cover <= 0.02) return 0;
  if (areaAt(x, z) === 0) return 0;
  const road = roadEdgeDistance(x, z);
  if (road < ROAD_KEEP[1]) cover *= smoothstep(ROAD_KEEP[0], ROAD_KEEP[1], road);
  if (cover <= 0.02) return 0;
  if (nearChannel(x, z, 0.4)) return 0;
  const paving = pavingDistance(x, z);
  if (paving < PAVING_KEEP[1]) cover *= smoothstep(PAVING_KEEP[0], PAVING_KEEP[1], paving);
  return cover <= 0.02 ? 0 : cover;
}

/** Numbers per clump in a tile: x, y, z, heading, scale, height, and rank. */
export const CLUMP_STRIDE = 7;

/** A tile of the grass grid. */
export interface GrassTileCoord {
  readonly column: number;
  readonly row: number;
}

/** The tiles within `radius` of a point, nearest first, with their distance. */
export function tilesWithin(
  x: number,
  z: number,
  radius: number,
): { readonly column: number; readonly row: number; readonly distance: number }[] {
  if (radius <= 0) return [];
  const found: { column: number; row: number; distance: number }[] = [];
  const minColumn = Math.floor((x - radius) / GRASS_TILE_METERS);
  const maxColumn = Math.floor((x + radius) / GRASS_TILE_METERS);
  const minRow = Math.floor((z - radius) / GRASS_TILE_METERS);
  const maxRow = Math.floor((z + radius) / GRASS_TILE_METERS);
  for (let column = minColumn; column <= maxColumn; column += 1) {
    for (let row = minRow; row <= maxRow; row += 1) {
      const minX = column * GRASS_TILE_METERS;
      const minZ = row * GRASS_TILE_METERS;
      const dx = Math.max(minX - x, 0, x - (minX + GRASS_TILE_METERS));
      const dz = Math.max(minZ - z, 0, z - (minZ + GRASS_TILE_METERS));
      const distance = Math.hypot(dx, dz);
      if (distance < radius) found.push({ column, row, distance });
    }
  }
  found.sort((a, b) => a.distance - b.distance);
  return found;
}

/** The terrain chunk that holds a grass tile: tiles divide chunks exactly. */
export function chunkOfTile(column: number, row: number): GrassTileCoord {
  const perChunk = CHUNK_METERS / GRASS_TILE_METERS;
  return { column: Math.floor(column / perChunk), row: Math.floor(row / perChunk) };
}

const TILE_SEED = 0x6a55;

/**
 * The clumps of a tile at a density, `CLUMP_STRIDE` numbers each, sorted by rank so that the
 * first `n` are the clumps a lower share draws. Candidates sit on a jittered grid; each takes
 * its height and footing from `ground` and its cover from `grassCover`, and is dropped where
 * nothing grows. `heading` turns the clump, `scale` sizes it, `height` stretches its blades.
 */
export function tileClumps(
  column: number,
  row: number,
  density: number,
  ground: (x: number, z: number) => GroundSample,
): Float32Array {
  if (density <= 0) return new Float32Array(0);
  const spacing = 1 / Math.sqrt(density);
  const steps = Math.max(1, Math.round(GRASS_TILE_METERS / spacing));
  const cell = GRASS_TILE_METERS / steps;
  const random = createRandom(Math.floor(hashUnit(column, row, 0, TILE_SEED) * 2 ** 32));
  const originX = column * GRASS_TILE_METERS;
  const originZ = row * GRASS_TILE_METERS;
  const clumps: number[][] = [];
  for (let i = 0; i < steps; i += 1) {
    for (let j = 0; j < steps; j += 1) {
      // Every candidate draws the same numbers, kept or not.
      const x = originX + (i + random()) * cell;
      const z = originZ + (j + random()) * cell;
      const heading = random() * Math.PI * 2;
      const scale = 0.8 + random() * 0.45;
      const tall = random();
      const rank = random();
      const sample = ground(x, z);
      const cover = grassCover(x, z, sample);
      if (cover <= 0) continue;
      clumps.push([x, sample.height, z, heading, scale, cover * (0.7 + tall * 0.55), rank]);
    }
  }
  clumps.sort((a, b) => (a[6] ?? 0) - (b[6] ?? 0));
  const out = new Float32Array(clumps.length * CLUMP_STRIDE);
  for (const [index, clump] of clumps.entries()) out.set(clump, index * CLUMP_STRIDE);
  return out;
}

/** How many of a tile's clumps (sorted by rank) a share draws. */
export function drawnCount(clumps: Float32Array, share: number): number {
  let low = 0;
  let high = clumps.length / CLUMP_STRIDE;
  while (low < high) {
    const middle = (low + high) >> 1;
    if ((clumps[middle * CLUMP_STRIDE + 6] ?? 1) < share) low = middle + 1;
    else high = middle;
  }
  return low;
}

/**
 * The clumps each tile draws this frame, nearest tiles first, within the preset's cap: a tile
 * draws the clumps its nearest point's share asks for, and once the cap is reached the farther
 * tiles draw fewer, then none.
 */
export function planDrawCounts(
  tiles: readonly { readonly distance: number; readonly clumps: Float32Array }[],
  preset: GrassPreset,
): number[] {
  let left = preset.maxClumps;
  return tiles.map((tile) => {
    const wanted = drawnCount(tile.clumps, grassShare(tile.distance, preset.radius));
    const drawn = Math.max(0, Math.min(wanted, left));
    left -= drawn;
    return drawn;
  });
}

/** The ground of a chunk at a point, with the linear tint of the ground there. */
export interface ChunkGround extends GroundSample {
  readonly tint: readonly [number, number, number];
}

/**
 * The ground of a terrain chunk at a world point inside it: the height of its drawn surface,
 * the slope of its cell, and the tint and soil hint between its samples.
 */
export function chunkGround(chunk: TerrainChunk, x: number, z: number): ChunkGround {
  const localX = x - chunk.originX;
  const localZ = z - chunk.originZ;
  const fx = clamp(localX / TERRAIN_CELL, 0, CHUNK_CELLS - 1e-6);
  const fz = clamp(localZ / TERRAIN_CELL, 0, CHUNK_CELLS - 1e-6);
  const i = Math.floor(fx);
  const j = Math.floor(fz);
  const u = fx - i;
  const v = fz - j;
  const corners = [
    sampleIndex(i, j),
    sampleIndex(i + 1, j),
    sampleIndex(i, j + 1),
    sampleIndex(i + 1, j + 1),
  ];
  const weights = [(1 - u) * (1 - v), u * (1 - v), (1 - u) * v, u * v];
  const h = corners.map((index) => chunk.heights[index] ?? 0);
  const gx = ((h[1] ?? 0) - (h[0] ?? 0)) * (1 - v) + ((h[3] ?? 0) - (h[2] ?? 0)) * v;
  const gz = ((h[2] ?? 0) - (h[0] ?? 0)) * (1 - u) + ((h[3] ?? 0) - (h[1] ?? 0)) * u;
  const slope = 1 - 1 / Math.hypot(gx / TERRAIN_CELL, 1, gz / TERRAIN_CELL);
  const tint = [0, 0, 0, 0];
  for (const [corner, index] of corners.entries()) {
    const weight = weights[corner] ?? 0;
    for (let channel = 0; channel < 4; channel += 1) {
      tint[channel] =
        (tint[channel] ?? 0) + ((chunk.tints[index * 4 + channel] ?? 0) / 255) * weight;
    }
  }
  return {
    height: surfaceHeight(chunk.heights, localX, localZ),
    slope,
    soil: tint[3] ?? 0,
    tint: [tint[0] ?? 0, tint[1] ?? 0, tint[2] ?? 0],
  };
}

/** The blades of one clump as plain arrays, for `meshFromArrays`. */
export interface ClumpGeometry {
  readonly positions: Float32Array;
  readonly normals: Float32Array;
  /** Per vertex: height share along the blade, 0, a random per blade, full alpha. */
  readonly colors: Uint8Array;
  readonly indices: Uint16Array;
}

/** The tallest blade of a clump at scale 1, in meters. */
export const CLUMP_HEIGHT = 0.55;

/**
 * One clump of `GRASS_BLADES` tapering blades, each a quad of two segments and a tip (three
 * triangles), leaning and curving away from the clump's middle. Normals lean toward the sky,
 * so the blades take the light like the ground under them from either side.
 */
export function clumpGeometry(seed = 0x9a55): ClumpGeometry {
  const random = createRandom(seed);
  const positions: number[] = [];
  const normals: number[] = [];
  const colors: number[] = [];
  const indices: number[] = [];
  for (let blade = 0; blade < GRASS_BLADES; blade += 1) {
    const angle = (blade / GRASS_BLADES) * Math.PI * 2 + random() * 1.1;
    const spread = 0.04 + random() * 0.12;
    const baseX = Math.sin(angle) * spread;
    const baseZ = Math.cos(angle) * spread;
    const height = CLUMP_HEIGHT * (0.55 + random() * 0.45);
    const lean = height * (0.25 + random() * 0.35);
    const outX = Math.sin(angle + (random() - 0.5) * 0.8);
    const outZ = Math.cos(angle + (random() - 0.5) * 0.8);
    // The blade's width runs across its lean; its face looks along the lean.
    const sideX = outZ;
    const sideZ = -outX;
    const halfWidth = 0.022 + random() * 0.012;
    const tone = Math.round(random() * 255);
    const point = (t: number): [number, number, number] => [
      baseX + outX * lean * t * t,
      height * t * (1 - 0.18 * t * t),
      baseZ + outZ * lean * t * t,
    ];
    const first = positions.length / 3;
    const rows: [number, number][] = [
      [0, halfWidth],
      [0.55, halfWidth * 0.72],
    ];
    for (const [t, half] of rows) {
      const [px, py, pz] = point(t);
      positions.push(
        px - sideX * half,
        py,
        pz - sideZ * half,
        px + sideX * half,
        py,
        pz + sideZ * half,
      );
    }
    const tip = point(1);
    positions.push(...tip);
    // The face normal (toward the lean) tipped up toward the sky.
    const ny = 0.75;
    const length = Math.hypot(outX * 0.55, ny, outZ * 0.55);
    for (let vertex = 0; vertex < 5; vertex += 1) {
      normals.push((outX * 0.55) / length, ny / length, (outZ * 0.55) / length);
    }
    const shares = [0, 0, 0.55, 0.55, 1];
    for (const share of shares) colors.push(Math.round(share * 255), 0, tone, 255);
    indices.push(
      first,
      first + 1,
      first + 3,
      first,
      first + 3,
      first + 2,
      first + 2,
      first + 3,
      first + 4,
    );
  }
  return {
    positions: Float32Array.from(positions),
    normals: Float32Array.from(normals),
    colors: Uint8Array.from(colors),
    indices: Uint16Array.from(indices),
  };
}
