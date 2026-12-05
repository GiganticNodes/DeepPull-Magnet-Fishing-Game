import { clearOfDressing } from '../placement/dressing.ts';
import { roadFencePanels } from '../placement/road-fences.ts';
import { clearOfLots } from '../placement/roadside-lots.ts';
import { areaAt, nearChannel, roadEdgeDistance } from '../world-layout.ts';
import { BIOMES, biomeWeights, emptyWeights, type Biome } from './biomes.ts';
import { CHUNK_METERS } from './chunks.ts';
import { lampPosts, roadSigns } from './furniture.ts';
import { patchNoise } from './noise.ts';
import { createRandom, hashUnit, smoothstep, type Random } from './random.ts';
import { TREE_SHARES, treeKindAt } from './tree-mix.ts';

/**
 * Props scattered over the land (PRD 15.3 group 2): trees, bushes, and rocks, from a seed per
 * chunk, so every client sees the same forest. Candidates sit on a jittered grid; each one
 * becomes a prop or nothing by the odds of the biome under it. Props never stand on a road, in
 * Town, in a lake area, or in a channel (the creek and the City River), never in the road
 * furniture (fences, lamp posts, signs) or the yards of the roadside lots
 * (`systems/placement/roadside-lots.ts`), and never in each other: of two props whose bodies
 * (`BODY_RADIUS`) would meet, the larger stays, so no trunk grows out of a rock. That rule only
 * reads the candidates, so a prop at the edge of a chunk is kept or dropped the same way
 * whichever chunk is built first. Each prop carries a `rank`: the renderer draws it when the
 * rank is below the prop density of the quality preset, so a lower preset thins the same props
 * instead of choosing other ones. Pure and deterministic.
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
    trees: TREE_SHARES.country,
    largeRocks: 0.2,
    grove: 0.72,
  },
  meadow: {
    tree: 0.02,
    bush: 0.05,
    rock: 0.01,
    trees: TREE_SHARES.meadow,
    largeRocks: 0.1,
    grove: 0.35,
  },
  woods: {
    tree: 0.78,
    bush: 0.12,
    rock: 0.03,
    trees: TREE_SHARES.woods,
    largeRocks: 0.3,
    grove: 0.15,
  },
  urban: {
    tree: 0.04,
    bush: 0.06,
    rock: 0.008,
    trees: TREE_SHARES.urban,
    largeRocks: 0.1,
    grove: 0.1,
  },
  rock: {
    tree: 0.05,
    bush: 0.04,
    rock: 0.2,
    trees: TREE_SHARES.rock,
    largeRocks: 0.35,
    grove: 0.1,
  },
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

/**
 * The room a prop takes on the ground per meter of its scale, measured on its asset: a tree's
 * trunk with its root flare (canopies may mingle), a bush's spread, a rock's body.
 */
export const BODY_RADIUS: Readonly<Record<ScatterKind, number>> = {
  broadleaf: 0.5,
  conifer: 0.5,
  palm: 0.4,
  bush: 0.7,
  rockSmall: 0.9,
  rockLarge: 1.25,
};

/** The farthest two props can reach toward each other: two of the largest rocks. */
const NEIGHBOR_METERS =
  2 * Math.max(...SCATTER_KINDS.map((kind) => BODY_RADIUS[kind] * SCALE_RANGE[kind][1]));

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

/** A pole or a fence rail of the road furniture: a segment and the room around it. */
interface FurniturePiece {
  readonly ax: number;
  readonly az: number;
  readonly bx: number;
  readonly bz: number;
  readonly radius: number;
}

/** Room around a lamp post's foot, a sign's posts, and a fence's posts and rails. */
const LAMP_ROOM = 0.35;
const SIGN_ROOM = 0.7;
const FENCE_ROOM = 0.25;
const FURNITURE_CELL_METERS = 16;

let furnitureCells: Map<string, FurniturePiece[]> | undefined;

function cellKey(column: number, row: number): string {
  return `${column},${row}`;
}

/** The road furniture by cells of `FURNITURE_CELL_METERS`, built once. */
function furnitureByCell(): Map<string, FurniturePiece[]> {
  if (furnitureCells !== undefined) return furnitureCells;
  const pieces: FurniturePiece[] = [
    ...lampPosts().map((lamp) => ({
      ax: lamp.x,
      az: lamp.z,
      bx: lamp.x,
      bz: lamp.z,
      radius: LAMP_ROOM,
    })),
    ...roadSigns().map(({ pose }) => ({
      ax: pose.x,
      az: pose.z,
      bx: pose.x,
      bz: pose.z,
      radius: SIGN_ROOM,
    })),
    ...roadFencePanels().map((panel) => ({
      ax: panel.x,
      az: panel.z,
      bx: panel.x + Math.sin(panel.heading) * panel.length,
      bz: panel.z + Math.cos(panel.heading) * panel.length,
      radius: FENCE_ROOM,
    })),
  ];
  const cells = new Map<string, FurniturePiece[]>();
  for (const piece of pieces) {
    const reach = piece.radius;
    const minColumn = Math.floor((Math.min(piece.ax, piece.bx) - reach) / FURNITURE_CELL_METERS);
    const maxColumn = Math.floor((Math.max(piece.ax, piece.bx) + reach) / FURNITURE_CELL_METERS);
    const minRow = Math.floor((Math.min(piece.az, piece.bz) - reach) / FURNITURE_CELL_METERS);
    const maxRow = Math.floor((Math.max(piece.az, piece.bz) + reach) / FURNITURE_CELL_METERS);
    for (let column = minColumn; column <= maxColumn; column += 1) {
      for (let row = minRow; row <= maxRow; row += 1) {
        const key = cellKey(column, row);
        const list = cells.get(key) ?? [];
        list.push(piece);
        cells.set(key, list);
      }
    }
  }
  furnitureCells = cells;
  return cells;
}

/** Distance from a point to a segment on the ground. */
function segmentDistance(piece: FurniturePiece, x: number, z: number): number {
  const dx = piece.bx - piece.ax;
  const dz = piece.bz - piece.az;
  const length = dx * dx + dz * dz;
  const t =
    length === 0
      ? 0
      : Math.max(0, Math.min(1, ((x - piece.ax) * dx + (z - piece.az) * dz) / length));
  return Math.hypot(piece.ax + dx * t - x, piece.az + dz * t - z);
}

/** True when a body of `radius` at a point keeps clear of every piece of road furniture. */
export function clearOfFurniture(x: number, z: number, radius: number): boolean {
  const cells = furnitureByCell();
  const minColumn = Math.floor((x - radius) / FURNITURE_CELL_METERS);
  const maxColumn = Math.floor((x + radius) / FURNITURE_CELL_METERS);
  const minRow = Math.floor((z - radius) / FURNITURE_CELL_METERS);
  const maxRow = Math.floor((z + radius) / FURNITURE_CELL_METERS);
  for (let column = minColumn; column <= maxColumn; column += 1) {
    for (let row = minRow; row <= maxRow; row += 1) {
      for (const piece of cells.get(cellKey(column, row)) ?? []) {
        if (segmentDistance(piece, x, z) < radius + piece.radius) return false;
      }
    }
  }
  return true;
}

/** True where a prop of a kind may stand: never in a channel, nor as close to it as to a road. */
export function canStand(kind: ScatterKind, x: number, z: number, ground: number): boolean {
  if (ground < WET_GROUND) return false;
  if (areaAt(x, z) !== undefined) return false;
  if (nearChannel(x, z, ROAD_CLEARANCE[kind])) return false;
  return roadEdgeDistance(x, z) >= ROAD_CLEARANCE[kind];
}

/** A candidate that became a prop by the odds of its biome, before the ground is asked. */
export interface ScatterCandidate {
  readonly kind: ScatterKind;
  readonly x: number;
  readonly z: number;
  readonly heading: number;
  readonly scale: number;
  readonly rank: number;
}

/** The radius of a candidate's body on the ground. */
export function bodyOf(candidate: ScatterCandidate): number {
  return BODY_RADIUS[candidate.kind] * candidate.scale;
}

/**
 * True when `a` keeps its place over `b` where their bodies meet: the larger body stays, and of
 * two alike the one with the lower rank (drawn on more presets).
 */
export function outranks(a: ScatterCandidate, b: ScatterCandidate): boolean {
  const difference = bodyOf(a) - bodyOf(b);
  if (difference !== 0) return difference > 0;
  if (a.rank !== b.rank) return a.rank < b.rank;
  return a.x < b.x || (a.x === b.x && a.z < b.z);
}

/**
 * The candidates of a chunk that became props by the odds of their biome, before the ground,
 * the roads, and the other props are asked; with `within`, only those at points it accepts.
 */
export function chunkCandidates(
  column: number,
  row: number,
  within?: (x: number, z: number) => boolean,
): ScatterCandidate[] {
  const found: ScatterCandidate[] = [];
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
      if (within !== undefined && !within(x, z)) continue;
      biomeWeights(x, z, weights);
      const grove = smoothstep(0.56, 0.74, patchNoise(x, z, 240, GROVE_SEED));
      const picked = pickKind(weights, grove, roll, share);
      if (picked === undefined) continue;
      // Palms only as the City River's riverside planting (`tree-mix.ts`).
      const kind = picked === 'palm' ? treeKindAt(picked, x, z, weights) : picked;
      const [low, high] = SCALE_RANGE[kind];
      found.push({ kind, x, z, heading, scale: low + (high - low) * size, rank });
    }
  }
  return found;
}

/**
 * The candidates of a chunk and of the edges of its eight neighbors that could meet one of the
 * chunk's own candidates.
 */
function neighborCandidates(column: number, row: number): ScatterCandidate[] {
  const minX = column * CHUNK_METERS - NEIGHBOR_METERS;
  const maxX = (column + 1) * CHUNK_METERS + NEIGHBOR_METERS;
  const minZ = row * CHUNK_METERS - NEIGHBOR_METERS;
  const maxZ = (row + 1) * CHUNK_METERS + NEIGHBOR_METERS;
  const near = (x: number, z: number) => x >= minX && x <= maxX && z >= minZ && z <= maxZ;
  const found: ScatterCandidate[] = [];
  for (let dc = -1; dc <= 1; dc += 1) {
    for (let dr = -1; dr <= 1; dr += 1) {
      if (dc === 0 && dr === 0) continue;
      found.push(...chunkCandidates(column + dc, row + dr, near));
    }
  }
  return found;
}

/** True when a candidate yields its place to another one whose body meets its own. */
function crowded(candidate: ScatterCandidate, others: readonly ScatterCandidate[]): boolean {
  const body = bodyOf(candidate);
  for (const other of others) {
    if (other === candidate) continue;
    const reach = body + bodyOf(other);
    const dx = other.x - candidate.x;
    const dz = other.z - candidate.z;
    if (Math.abs(dx) >= reach || Math.abs(dz) >= reach) continue;
    if (dx * dx + dz * dz < reach * reach && outranks(other, candidate)) return true;
  }
  return false;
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
  const own = chunkCandidates(column, row);
  const others = [...own, ...neighborCandidates(column, row)];
  for (const candidate of own) {
    const { kind, x, z, scale } = candidate;
    if (crowded(candidate, others)) continue;
    if (!clearOfFurniture(x, z, bodyOf(candidate))) continue;
    if (!clearOfLots(x, z, bodyOf(candidate))) continue;
    if (!clearOfDressing(x, z, bodyOf(candidate))) continue;
    const ground = surface(x, z);
    if (!canStand(kind, x, z, ground)) continue;
    found[kind].push(x, ground - SINK[kind] * scale, z, candidate.heading, scale, candidate.rank);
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
