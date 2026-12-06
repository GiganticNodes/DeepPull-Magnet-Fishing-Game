import type { PavingSet } from '../../assets/paving-textures.ts';

/**
 * How each kind of paved ground looks (bug 112, ADR 0007): which scanned texture set it draws,
 * the color it averages to, and how its edges meet the grass. Presentation only, pure; the
 * material (`paving-material.ts`) turns a look into uniforms and the mesh (`paving-mesh.ts`)
 * builds each piece's edge band from `band`.
 */

/**
 * The kinds of paved ground: Town's square of old granite setts, the gravel paths (Town's and
 * the lots' footpaths), the lots' concrete forecourts, their asphalt driveways, the farms'
 * packed earth, and the fuel station's oil stained forecourt slab (bug 117, `station-slab.ts`).
 */
export type PavingKind = 'stone' | 'gravel' | 'concrete' | 'asphalt' | 'earth' | 'station';

export const PAVING_KINDS: readonly PavingKind[] = [
  'stone',
  'gravel',
  'concrete',
  'asphalt',
  'earth',
  'station',
];

/** The texture set of a kind: a paving set, or the terrain's soil layer. */
export type PavingTexture = { readonly paving: PavingSet } | { readonly ground: 'soil' };

export interface PavingLook {
  readonly texture: PavingTexture;
  /**
   * The sRGB color the albedo averages to: the scan brings the detail, this the tone. The road
   * shoulder at a lot's way in takes the same color (`LOT_PAVING_COLORS`, bug 97).
   */
  readonly color: string;
  /**
   * Width of the edge band in meters, where the edge effects live (`paving-mesh.ts`): the ragged
   * cut, the dirt fringe, the kerb. A narrow piece gets a narrower band.
   */
  readonly band: number;
  /**
   * Share of the band an exposed edge may be eaten into by the grass, raggedly: 0 keeps a clean
   * edge. Where the piece meets a road or other paving the edge stays whole.
   */
  readonly ragged: number;
  /** How far the dirt at the edge darkens the surface, 0 to 1. */
  readonly fringe: number;
  /** Width in meters of the kerb stones along an exposed edge; 0 for none. */
  readonly kerb: number;
  /** Spacing in meters of the slab joints (local frame of the piece); 0 for none. */
  readonly joints: number;
  /** Strength of the worn tire tracks along the piece, 0 to 1. */
  readonly tracks: number;
  /**
   * Share of a second, turned and larger sample against the repeat, 0 to 1: only for random
   * textures (gravel, asphalt, concrete, earth), never for a laid pattern.
   */
  readonly antiTile: number;
  /** Turn of the texture in radians, so laid rows follow the street. */
  readonly turn: number;
  /** Strength of the normal map. */
  readonly relief: number;
  /** Scale of the scans' gloss (one minus roughness): below 1 so no surface shines like plastic. */
  readonly gloss: number;
  /**
   * Strength of the oil stains, 0 to 1: drawn where the material's stain list puts them (the
   * fuel station's, `stationOilStains`); 0 for none.
   */
  readonly stains: number;
}

/** The sRGB color of the kerb stones of Town's square: a lighter, smoother granite. */
export const KERB_COLOR = '#a9a49a';

export const PAVING_LOOKS: Readonly<Record<PavingKind, PavingLook>> = {
  // Old granite setts in grey and rose with grass in the joints, a kerb of long edging stones
  // where the square meets the grass, and grime gathered along it. The setts follow the
  // crossroads (the Town roads run along the diagonals).
  stone: {
    texture: { paving: 'stone' },
    color: '#938b7f',
    band: 1.4,
    ragged: 0,
    fringe: 0.22,
    kerb: 0.28,
    joints: 0,
    tracks: 0,
    antiTile: 0,
    turn: Math.PI / 4,
    relief: 1,
    gloss: 0.5,
    stains: 0,
  },
  // Compacted sandy gravel with pebbles; the grass eats into its edge and the soil shows through.
  gravel: {
    texture: { paving: 'gravel' },
    color: '#a59d8d',
    band: 0.6,
    ragged: 0.45,
    fringe: 0.4,
    kerb: 0,
    joints: 0,
    tracks: 0,
    antiTile: 0.5,
    turn: 0.3,
    relief: 0.9,
    gloss: 0.45,
    stains: 0,
  },
  // Weathered concrete poured in 3 m slabs, a clean but dirty edge.
  concrete: {
    texture: { paving: 'concrete' },
    color: '#8f8c86',
    band: 0.4,
    ragged: 0.12,
    fringe: 0.3,
    kerb: 0,
    joints: 3,
    tracks: 0,
    antiTile: 0.45,
    turn: 0.7,
    relief: 0.7,
    gloss: 0.55,
    stains: 0,
  },
  // Worn light asphalt, polished in the wheel tracks, crumbling a little at the edge. Its tone
  // is the driveway color the road shoulder takes at the driveway's mouth (bug 97).
  asphalt: {
    texture: { paving: 'asphalt' },
    color: '#6f6c66',
    band: 0.45,
    ragged: 0.3,
    fringe: 0.3,
    kerb: 0,
    joints: 0,
    tracks: 1,
    antiTile: 0.5,
    turn: 1.1,
    relief: 0.6,
    gloss: 0.55,
    stains: 0,
  },
  // A farm's packed earth: the terrain's soil scan, its wide edge fraying into the grass.
  earth: {
    texture: { ground: 'soil' },
    color: '#7a6650',
    band: 0.9,
    ragged: 0.55,
    fringe: 0.25,
    kerb: 0,
    joints: 0,
    tracks: 0.6,
    antiTile: 0.5,
    turn: 0.2,
    relief: 0.9,
    gloss: 0.4,
    stains: 0,
  },
  // The fuel station's forecourt: the weathered concrete of the forecourts in larger bays, oil
  // and fuel stains at the pumps, its edge fraying into the model's own mossy rim (all its edges
  // count as exposed, `station-slab.ts`).
  station: {
    texture: { paving: 'concrete' },
    color: '#766d60',
    band: 0.5,
    ragged: 0.4,
    fringe: 0.25,
    kerb: 0,
    joints: 2.85,
    tracks: 0,
    antiTile: 0.45,
    turn: 0.25,
    relief: 0.7,
    gloss: 0.55,
    stains: 1,
  },
};

/**
 * The band of a piece of `kind` whose narrowest width is `width` meters: the kind's band, or
 * less on a narrow piece, so the band never reaches the middle.
 */
export function pavingBand(kind: PavingKind, width: number): number {
  return Math.max(0, Math.min(PAVING_LOOKS[kind].band, width * 0.4));
}
