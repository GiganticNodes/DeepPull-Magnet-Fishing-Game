import { channelCorridors, channelDistance } from '../world-layout.ts';
import { BIOMES } from './biomes.ts';

/**
 * Which trees the region's scatter grows (presentation only). The region is temperate: deer,
 * buffalo, conifer woods, and meadow farmland. Broadleaf and conifer trees grow on the open
 * land, the meadows, and the woods. Palms are no wild tree here: they stand only as a planted
 * promenade along the City River, on the urban bank, within `PALM_RIVER_METERS` of the river's
 * corridor. A candidate that drew a palm anywhere else becomes a broadleaf, so no random draw
 * moves and the rest of the scatter stays where it was. Pure and deterministic.
 */

/** Palms stand at most this far from the City River's corridor. */
export const PALM_RIVER_METERS = 45;

/** The urban biome must weigh at least this much where a palm stands. */
export const PALM_URBAN_WEIGHT = 0.5;

const URBAN_INDEX = BIOMES.indexOf('urban');

/** Shares of the tree kinds per biome: broadleaf, conifer, palm. */
export const TREE_SHARES = {
  country: [0.7, 0.3, 0],
  meadow: [0.8, 0.2, 0],
  woods: [0.35, 0.65, 0],
  // Riverside palms are swapped out away from the water by `treeKindAt`.
  urban: [0.55, 0.1, 0.35],
  rock: [0, 1, 0],
} as const satisfies Readonly<Record<(typeof BIOMES)[number], readonly [number, number, number]>>;

/** True where a planted palm may stand: the urban bank along the City River. */
export function palmAllowed(x: number, z: number, weights: ArrayLike<number>): boolean {
  if ((weights[URBAN_INDEX] ?? 0) < PALM_URBAN_WEIGHT) return false;
  const river = channelCorridors().find((corridor) => corridor.id === 'river');
  return river !== undefined && channelDistance(river, x, z) <= PALM_RIVER_METERS;
}

export type TreeKind = 'broadleaf' | 'conifer' | 'palm';

/** The tree a candidate grows, from the kind its draw picked and where it stands. */
export function treeKindAt(
  picked: TreeKind,
  x: number,
  z: number,
  weights: ArrayLike<number>,
): TreeKind {
  return picked === 'palm' && !palmAllowed(x, z, weights) ? 'broadleaf' : picked;
}
