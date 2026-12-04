import { areaAt, nearChannel, roadEdgeDistance } from '../world-layout.ts';
import { BIOMES, biomeWeights, emptyWeights, type Biome } from './biomes.ts';
import { CHUNK_METERS } from './chunks.ts';
import { patchNoise } from './noise.ts';
import { createRandom, hashUnit, smoothstep, type Random } from './random.ts';

/**
 * Props scattered over the land (PRD 15.3 group 2): trees, bushes, and rocks, from a seed per
 * chunk, so every client sees the same forest. Candidates sit on a jittered grid; each one
 * becomes a prop or nothing by the odds of the biome under it. Props never stand on a road, in
 * Town, in a lake area, or in a channel (the creek and the City River). Each prop carries a
 * `rank`: the renderer draws it when the rank is below the prop density of the quality preset,
 * so a lower preset thins the same props instead of choosing other ones. Pure and deterministic.
 */

export const SCATTER_KINDS = [
  'broadleaf',
  'conifer',
  'palm',
  'bush',
  'rockSmall',
  'rockLarge',
] as const;

export type ScatterKind = (typeof SCATTER_KINDS)[number];

/** Numbers per prop in a scatter array: x, y, z, heading, scale, rank. */
export const SCATTER_STRIDE = 6;

/** The props of one chunk per kind, `SCATTER_STRIDE` numbers each, in world coordinates. */
export type ChunkScatter = Readonly<Record<ScatterKind, Float32Array>>;

/** Spacing of the candidate grid. */
export const CANDIDATE_METERS = 8;

/** How far each kind keeps from the edge of a road surface. */
export const ROAD_CLEARANCE: Readonly<Record<ScatterKind, number>> = {
  broadleaf: 6,
  conifer: 6,
  palm: 6,
  bush: 3,
  rockSmall: 2.5,
  rockLarge: 7,
};

/** Ground lower than this is the creek bed or a lake: nothing grows there. */
const WET_GROUND = -0.3;

const SCATTER_SEED = 0x5ca7;
const GROVE_SEED = 0x6a0e;

interface BiomeOdds {
  readonly tree: number;
  readonly bush: number;
  readonly rock: number;
  /** Shares of the tree kinds: broadleaf, conifer, palm. */
  readonly trees: readonly [number, number, number];
  /** Share of large rocks among rocks. */
  readonly largeRocks: number;
  /** Extra tree odds inside groves of the grove noise. */
  readonly grove: number;
}

const ODDS: Readonly<Record<Biome, BiomeOdds>> = {
  country: {
    tree: 0.03,
    bush: 0.05,
    rock: 0.012,
    trees: [0.7, 0.3, 0],
    largeRocks: 0.2,
    grove: 0.72,
  },
  meadow: {
    tree: 0.02,
    bush: 0.05,
    rock: 0.01,
    trees: [0.85, 0, 0.15],
    largeRocks: 0.1,
    grove: 0.35,
  },
  woods: {
    tree: 0.78,
    bush: 0.12,
    rock: 0.03,
    trees: [0.35, 0.65, 0],
    largeRocks: 0.3,
    grove: 0.15,
  },
  urban: {
    tree: 0.04,
    bush: 0.06,
    rock: 0.008,
    trees: [0.5, 0, 0.5],
    largeRocks: 0.1,
    grove: 0.1,
  },
  rock: { tree: 0.05, bush: 0.04, rock: 0.2, trees: [0, 1, 0], largeRocks: 0.35, grove: 0.1 },
};

const SCALE_RANGE: Readonly<Record<ScatterKind, readonly [number, number]>> = {
  broadleaf: [0.75, 1.3],
  conifer: [0.8, 1.45],
  palm: [0.85, 1.2],
  bush: [0.6, 1.25],
  rockSmall: [0.4, 1.1],
  rockLarge: [1.4, 3.2],
};

/** How deep a prop's base sits in the ground per meter of scale, so slopes never show a gap. */
const SINK: Readonly<Record<ScatterKind, number>> = {
  broadleaf: 0.15,
  conifer: 0.15,
  palm: 0.15,
  bush: 0.1,
  rockSmall: 0.25,
  rockLarge: 0.3,
};

/** The kind a candidate becomes, from two draws and the biome weights there. */
function pickKind(
  weights: ArrayLike<number>,
  grove: number,
  roll: number,
  share: number,
): ScatterKind | undefined {
  let tree = 0;
  let bush = 0;
  let rock = 0;
  let broadleaf = 0;
  let conifer = 0;
  let largeRocks = 0;
  for (let index = 0; index < BIOMES.length; index += 1) {
    const weight = weights[index] ?? 0;
    const biome = BIOMES[index];
    if (weight <= 0 || biome === undefined) continue;
    const odds = ODDS[biome];
    tree += weight * Math.min(0.9, odds.tree + odds.grove * grove);
    bush += weight * odds.bush;
    rock += weight * odds.rock;
    broadleaf += weight * odds.trees[0];
    conifer += weight * odds.trees[1];
    largeRocks += weight * odds.largeRocks;
  }
  if (roll < tree) {
    if (share < broadleaf) return 'broadleaf';
    return share < broadleaf + conifer ? 'conifer' : 'palm';
  }
  if (roll < tree + bush) return 'bush';
  if (roll < tree + bush + rock) return share < largeRocks ? 'rockLarge' : 'rockSmall';
  return undefined;
}

/** True where a prop of a kind may stand: never in a channel, nor as close to it as to a road. */
export function canStand(kind: ScatterKind, x: number, z: number, ground: number): boolean {
  if (ground < WET_GROUND) return false;
  if (areaAt(x, z) !== undefined) return false;
  if (nearChannel(x, z, ROAD_CLEARANCE[kind])) return false;
  return roadEdgeDistance(x, z) >= ROAD_CLEARANCE[kind];
}

/**
 * The props of a chunk.
 *
 * @param surface Height of the drawn ground at a world point inside the chunk.
 */
export function scatterChunk(
  column: number,
  row: number,
  surface: (x: number, z: number) => number,
): ChunkScatter {
  const found: Record<ScatterKind, number[]> = {
    broadleaf: [],
    conifer: [],
    palm: [],
    bush: [],
    rockSmall: [],
    rockLarge: [],
  };
  const random: Random = createRandom(Math.floor(hashUnit(column, row, 0, SCATTER_SEED) * 2 ** 32));
  const weights = emptyWeights();
  const originX = column * CHUNK_METERS;
  const originZ = row * CHUNK_METERS;
  const steps = CHUNK_METERS / CANDIDATE_METERS;
  for (let i = 0; i < steps; i += 1) {
    for (let j = 0; j < steps; j += 1) {
      // Every candidate draws the same numbers, kept or not, so one candidate never shifts another.
      const x = originX + (i + random()) * CANDIDATE_METERS;
      const z = originZ + (j + random()) * CANDIDATE_METERS;
      const roll = random();
      const share = random();
      const heading = random() * Math.PI * 2;
      const size = random();
      const rank = random();
      biomeWeights(x, z, weights);
      const grove = smoothstep(0.56, 0.74, patchNoise(x, z, 240, GROVE_SEED));
      const kind = pickKind(weights, grove, roll, share);
      if (kind === undefined) continue;
      const ground = surface(x, z);
      if (!canStand(kind, x, z, ground)) continue;
      const [low, high] = SCALE_RANGE[kind];
      const scale = low + (high - low) * size;
      found[kind].push(x, ground - SINK[kind] * scale, z, heading, scale, rank);
    }
  }
  return {
    broadleaf: Float32Array.from(found.broadleaf),
    conifer: Float32Array.from(found.conifer),
    palm: Float32Array.from(found.palm),
    bush: Float32Array.from(found.bush),
    rockSmall: Float32Array.from(found.rockSmall),
    rockLarge: Float32Array.from(found.rockLarge),
  };
}

/** The scale range of a kind, for tests and placeholders. */
export function scaleRangeOf(kind: ScatterKind): readonly [number, number] {
  return SCALE_RANGE[kind];
}
