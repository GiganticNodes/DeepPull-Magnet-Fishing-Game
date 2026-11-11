import type { PerLake } from '@deeppull/game-data';

import type { Biome } from './biomes.ts';

/**
 * The colors of the land, as sRGB hex values close to the shared asset palette (PRD 15.1).
 * Terrain faces mix them by biome, slope, and patches of dry grass; the lake banks and beds
 * take the color of their lake's biome.
 */

export interface GroundColors {
  readonly grass: number;
  /** Patches of dry or flowering grass. */
  readonly dry: number;
  /** Bare soil on slopes. */
  readonly dirt: number;
  /** Rock on the steepest slopes. */
  readonly rock: number;
}

export const GROUND_COLORS: Readonly<Record<Biome, GroundColors>> = {
  country: { grass: 0x7c9c58, dry: 0x9aa862, dirt: 0x8b7650, rock: 0x80786c },
  meadow: { grass: 0x8bb05a, dry: 0xb3b866, dirt: 0x9a7d52, rock: 0x8a8172 },
  woods: { grass: 0x55803f, dry: 0x6b7a3c, dirt: 0x6f5a3b, rock: 0x6f6b62 },
  urban: { grass: 0x869a63, dry: 0x9c9a74, dirt: 0x8f8669, rock: 0x8e8a82 },
  rock: { grass: 0x8e9472, dry: 0xa39a84, dirt: 0x9b8f7c, rock: 0x8a8276 },
};

/** The bank of each lake, in lake order: sand, forest mud, concrete, and gravel. */
export const SHORE_COLORS: PerLake<number> = [0xcdb98a, 0x6e5b40, 0xa19f97, 0xa0968a];
/** The bed under the water of each lake, in lake order. */
export const LAKEBED_COLORS: PerLake<number> = [0x6b6a4c, 0x4b4a36, 0x57574f, 0x6a6a66];

/** The creek under the bridge: muddy banks and a pebble bed. */
export const CREEK_COLORS = { bank: 0x7a6a4c, bed: 0x8a8070 } as const;

/** The road surfaces and their edges. */
export const ROAD_COLORS = {
  asphalt: 0x6d6a63,
  line: 0xd9d6cc,
  gravel: 0x8e8576,
  dirt: 0x8a7354,
  rut: 0x6e5a40,
  grassStrip: 0x6f8f4c,
  verge: 0x7d8a55,
  plank: 0x8a6a45,
  plankEdge: 0x6f5436,
} as const;
