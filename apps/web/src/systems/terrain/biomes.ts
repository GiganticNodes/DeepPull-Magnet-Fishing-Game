import { LAKE_IDS, forLake, type LakeId, type PerLake } from '@deeppull/game-data';

import { placeOf, roadOf } from '../world-layout.ts';
import { TERRAIN_BOUNDS } from './ground.ts';
import { valueNoise } from './noise.ts';
import { smoothstep } from './random.ts';

/**
 * The biomes of the region (PRD 5.1, 15.3 group 1): the open countryside, and one biome around
 * each lake that also reaches along the last stretch of its road. Village Pond lies in meadows
 * and farmland, Forest Lake deep in the woods at the end of a forest track, City River on an
 * urban bank, and Quarry Lake among bare rock. Terrain colors and scattered props follow the
 * weights of `biomeWeights`. Pure and deterministic.
 */

export type Biome = 'country' | 'meadow' | 'woods' | 'urban' | 'rock';

export const BIOMES = [
  'country',
  'meadow',
  'woods',
  'urban',
  'rock',
] as const satisfies readonly Biome[];

/** The biome around each lake, in lake order. */
export const LAKE_BIOMES: PerLake<Exclude<Biome, 'country'>> = ['meadow', 'woods', 'urban', 'rock'];

/** Weights of the biomes at a point, summing to 1, in the order of `BIOMES`. */
export type BiomeWeights = [number, number, number, number, number];

interface Reach {
  /** Full strength within this distance of the lake center. */
  readonly coreMeters: number;
  /** No strength past this distance. */
  readonly outerMeters: number;
  /** The road counts from this many meters out of Town. */
  readonly roadFromMeters: number;
  /** Full strength within this distance of that stretch of road, none past `roadOuterMeters`. */
  readonly roadCoreMeters: number;
  readonly roadOuterMeters: number;
}

const REACHES: PerLake<Reach> = [
  {
    coreMeters: 260,
    outerMeters: 520,
    roadFromMeters: 430,
    roadCoreMeters: 60,
    roadOuterMeters: 160,
  },
  {
    coreMeters: 360,
    outerMeters: 700,
    roadFromMeters: 240,
    roadCoreMeters: 70,
    roadOuterMeters: 170,
  },
  {
    coreMeters: 170,
    outerMeters: 360,
    roadFromMeters: 800,
    roadCoreMeters: 40,
    roadOuterMeters: 110,
  },
  {
    coreMeters: 300,
    outerMeters: 620,
    roadFromMeters: 1_700,
    roadCoreMeters: 80,
    roadOuterMeters: 220,
  },
];

/** Spacing of the precomputed influence grid. */
const GRID_METERS = 32;
/** Biome borders wobble by up to this many meters, so they never look drawn with a compass. */
const WARP_METERS = 70;
const WARP_WAVELENGTH = 220;
const WARP_SEED = 0xb10;

interface Segment {
  readonly ax: number;
  readonly az: number;
  readonly bx: number;
  readonly bz: number;
}

function segmentDistance(segment: Segment, x: number, z: number): number {
  const dx = segment.bx - segment.ax;
  const dz = segment.bz - segment.az;
  const lengthSquared = dx * dx + dz * dz;
  const share =
    lengthSquared === 0
      ? 0
      : Math.min(1, Math.max(0, ((x - segment.ax) * dx + (z - segment.az) * dz) / lengthSquared));
  return Math.hypot(x - (segment.ax + dx * share), z - (segment.az + dz * share));
}

/** The stretch of a lake's road that carries its biome, as a coarse polyline. */
function roadStretch(lakeId: LakeId, fromMeters: number): Segment[] {
  const points = roadOf(lakeId).filter(
    (point, index) => point.meters >= fromMeters && index % 3 === 0,
  );
  const last = roadOf(lakeId).at(-1);
  if (last !== undefined) points.push(last);
  const segments: Segment[] = [];
  for (let index = 1; index < points.length; index += 1) {
    const a = points[index - 1];
    const b = points[index];
    if (a === undefined || b === undefined) continue;
    segments.push({ ax: a.x, az: a.z, bx: b.x, bz: b.z });
  }
  return segments;
}

/** Strength of a lake's biome at a point, 0 to 1, before the borders wobble. */
export function lakeInfluence(lakeId: LakeId, x: number, z: number): number {
  const reach = forLake(REACHES, lakeId);
  const center = placeOf(lakeId);
  const influence =
    1 - smoothstep(reach.coreMeters, reach.outerMeters, Math.hypot(x - center.x, z - center.z));
  if (influence >= 1) return 1;
  const stretch = stretchOf(lakeId);
  // Most points lie far from the stretch: its bounding box rules them out cheaply.
  const outside = Math.hypot(
    Math.max(stretch.minX - x, 0, x - stretch.maxX),
    Math.max(stretch.minZ - z, 0, z - stretch.maxZ),
  );
  if (outside >= reach.roadOuterMeters) return influence;
  let nearest = Infinity;
  for (const segment of stretch.segments) {
    nearest = Math.min(nearest, segmentDistance(segment, x, z));
  }
  return Math.max(influence, 1 - smoothstep(reach.roadCoreMeters, reach.roadOuterMeters, nearest));
}

interface Stretch {
  readonly segments: readonly Segment[];
  readonly minX: number;
  readonly maxX: number;
  readonly minZ: number;
  readonly maxZ: number;
}

const stretches = new Map<LakeId, Stretch>();

function stretchOf(lakeId: LakeId): Stretch {
  let stretch = stretches.get(lakeId);
  if (stretch === undefined) {
    const segments = roadStretch(lakeId, forLake(REACHES, lakeId).roadFromMeters);
    const xs = segments.flatMap((segment) => [segment.ax, segment.bx]);
    const zs = segments.flatMap((segment) => [segment.az, segment.bz]);
    stretch = {
      segments,
      minX: Math.min(...xs),
      maxX: Math.max(...xs),
      minZ: Math.min(...zs),
      maxZ: Math.max(...zs),
    };
    stretches.set(lakeId, stretch);
  }
  return stretch;
}

const GRID_COLUMNS = Math.ceil((TERRAIN_BOUNDS.maxX - TERRAIN_BOUNDS.minX) / GRID_METERS) + 2;
const GRID_ROWS = Math.ceil((TERRAIN_BOUNDS.maxZ - TERRAIN_BOUNDS.minZ) / GRID_METERS) + 2;

let grid: Float32Array | undefined;

/** The influence of every lake at every grid point, computed once on first use. */
function influenceGrid(): Float32Array {
  if (grid !== undefined) return grid;
  const built = new Float32Array(GRID_COLUMNS * GRID_ROWS * LAKE_IDS.length);
  for (let column = 0; column < GRID_COLUMNS; column += 1) {
    const x = TERRAIN_BOUNDS.minX + column * GRID_METERS;
    for (let row = 0; row < GRID_ROWS; row += 1) {
      const z = TERRAIN_BOUNDS.minZ + row * GRID_METERS;
      const base = (column * GRID_ROWS + row) * LAKE_IDS.length;
      for (const [index, lakeId] of LAKE_IDS.entries()) {
        built[base + index] = lakeInfluence(lakeId, x, z);
      }
    }
  }
  grid = built;
  return built;
}

/** The influence of one lake at a point, bilinear between grid points. */
function sampleGrid(values: Float32Array, lakeIndex: number, x: number, z: number): number {
  const gx = Math.min(Math.max((x - TERRAIN_BOUNDS.minX) / GRID_METERS, 0), GRID_COLUMNS - 1.001);
  const gz = Math.min(Math.max((z - TERRAIN_BOUNDS.minZ) / GRID_METERS, 0), GRID_ROWS - 1.001);
  const column = Math.floor(gx);
  const row = Math.floor(gz);
  const u = gx - column;
  const v = gz - row;
  const stride = LAKE_IDS.length;
  const i00 = (column * GRID_ROWS + row) * stride + lakeIndex;
  const i10 = i00 + GRID_ROWS * stride;
  const top = (values[i00] ?? 0) * (1 - u) + (values[i10] ?? 0) * u;
  const bottom = (values[i00 + stride] ?? 0) * (1 - u) + (values[i10 + stride] ?? 0) * u;
  return top * (1 - v) + bottom * v;
}

/**
 * The weights of the biomes at a point, written into `out` (in the order of `BIOMES`) and
 * returned. The lake biomes fade into the countryside over a few hundred meters.
 */
export function biomeWeights(x: number, z: number, out: BiomeWeights): BiomeWeights {
  const values = influenceGrid();
  const warpX =
    x + (valueNoise(x / WARP_WAVELENGTH, z / WARP_WAVELENGTH, WARP_SEED) - 0.5) * 2 * WARP_METERS;
  const warpZ =
    z +
    (valueNoise(x / WARP_WAVELENGTH, z / WARP_WAVELENGTH, WARP_SEED + 7) - 0.5) * 2 * WARP_METERS;
  let lakes = 0;
  for (let index = 0; index < LAKE_IDS.length; index += 1) {
    const weight = sampleGrid(values, index, warpX, warpZ);
    out[index + 1] = weight;
    lakes += weight;
  }
  if (lakes > 1) {
    for (let index = 1; index < out.length; index += 1) out[index] = (out[index] ?? 0) / lakes;
    out[0] = 0;
  } else {
    out[0] = 1 - lakes;
  }
  return out;
}

/** A fresh weights array, for callers that keep one per loop. */
export function emptyWeights(): BiomeWeights {
  return [1, 0, 0, 0, 0];
}

/** The biome with the largest weight at a point. */
export function dominantBiome(x: number, z: number): Biome {
  const weights = biomeWeights(x, z, emptyWeights());
  let best = 0;
  for (let index = 1; index < weights.length; index += 1) {
    if ((weights[index] ?? 0) > (weights[best] ?? 0)) best = index;
  }
  return BIOMES[best] ?? 'country';
}
