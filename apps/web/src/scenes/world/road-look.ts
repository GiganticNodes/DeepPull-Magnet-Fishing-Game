import { WIDE_ROAD_METERS } from '@deeppull/game-data';

import { GROUND_TEXTURES } from '../../assets/ground-textures.ts';
import { PAVING_TEXTURES } from '../../assets/paving-textures.ts';
import { linearColor } from '../../engine/math/color.ts';
import { ROAD_DETAIL_CODES, type RoadDetail } from '../../systems/terrain/road-mesh.ts';
import type { Quality } from '../../systems/quality.ts';
import { SOAKED } from '../sky/wet-surfaces.ts';
import type { PavingTexture } from './paving-look.ts';

/**
 * How the road surfaces look (bug 117, ADR 0007 points 2 and 8): which scanned set each detail
 * of the road mesh draws (`RoadDetail`, read per vertex from `RoadMesh.surface`), and the wear
 * of a country road laid over it in the material (`road-material.ts`): darker tire tracks along
 * both lanes, an oily line between them, repair patches with tar seams, sealed and open cracks,
 * and wide tint changes. Presentation only, pure; the scans are the ones already shipped for the
 * paving and the terrain (`paving-textures.ts`, `ground-textures.ts`), so the roads add no
 * texture memory.
 */

/** The details that draw a scan: everything but the plain planks of the old bridge. */
export type RoadScan = Exclude<RoadDetail, 'plank'>;

export const ROAD_SCANS: readonly RoadScan[] = ['asphalt', 'gravel', 'soil'];

export interface RoadScanLook {
  /** The shipped set the scan comes from. */
  readonly texture: PavingTexture;
  /**
   * One repeat of the scan covers its set's tile size times this, so the road's asphalt does not
   * repeat in step with the driveways that draw the same set.
   */
  readonly scale: number;
  /** Turn of the scan in radians. */
  readonly turn: number;
  /** Share of a second, turned and larger sample against the repeat, 0 to 1. */
  readonly antiTile: number;
  /** Strength of the normal map. */
  readonly relief: number;
}

export const ROAD_SCAN_LOOKS: Readonly<Record<RoadScan, RoadScanLook>> = {
  // Asphalt031: a fine aggregate, worn smooth, as on an old country road.
  asphalt: { texture: { paving: 'asphalt' }, scale: 1.35, turn: 0.45, antiTile: 0.5, relief: 0.75 },
  // Ground062S: compacted sandy gravel with pebbles, the shoulders and footpath mouths.
  gravel: { texture: { paving: 'gravel' }, scale: 1, turn: 1.3, antiTile: 0.5, relief: 0.9 },
  // Ground067: the terrain's soil, the forest track and a farmyard's mouth.
  soil: { texture: { ground: 'soil' }, scale: 1, turn: 2.2, antiTile: 0.5, relief: 0.9 },
};

/** The tile size and mean linear color of a scan, from the generated lists. */
export function roadScanOf(scan: RoadScan): {
  readonly tileMeters: number;
  readonly mean: readonly [number, number, number];
} {
  const texture = ROAD_SCAN_LOOKS[scan].texture;
  const info =
    'paving' in texture ? PAVING_TEXTURES.get(texture.paving) : GROUND_TEXTURES.get(texture.ground);
  if (info === undefined) return { tileMeters: 2, mean: [0.2, 0.2, 0.2] };
  return { tileMeters: info.tileMeters * ROAD_SCAN_LOOKS[scan].scale, mean: info.mean };
}

/**
 * The sRGB color of the asphalt under worn paint: the ribbon's own asphalt (`ROAD_COLORS`), so a
 * worn speck of a line shows the road it was painted on.
 */
export const ROAD_ASPHALT_COLOR = '#6d6a63';

/**
 * The bare asphalt's tone against the strip color it is drawn in: a little darker and cooler,
 * as weathered bitumen with grey aggregate (the paint, shoulders, and ways keep their colors).
 */
export const ROAD_ASPHALT_TONE: readonly [number, number, number] = [0.84, 0.87, 0.93];

/** The lanes and their wear, in meters across the road from its center line. */
export const ROAD_LANES = {
  /** Half the carriageway of a two lane road. */
  halfWidth: WIDE_ROAD_METERS / 2,
  /** The middle of each lane. */
  laneCenter: WIDE_ROAD_METERS / 4,
  /** Half the track of a car: its wheels run this far either side of the lane's middle. */
  halfGauge: 0.78,
  /** Width of a worn tire track (the falloff of its band). */
  trackWidth: 0.36,
  /** How much darker the tracks are, 0 to 1. */
  trackDarken: 0.32,
  /** The tracks fade in over these road meters from a junction, where cars turn. */
  junctionFade: [6, 16] as const,
};

/** The repairs and cracks of the asphalt. */
export const ROAD_WEAR = {
  /** The road is cut into cells this long; a cell may hold one patch per lane. */
  patchCell: 13,
  /** Share of the cells of a lane with a patch. */
  patchChance: 0.12,
  /** No patch within this many road meters of a junction, fading in over the next few. */
  patchFrom: [18, 26] as const,
  /** Darkest and lightest tone of a patch against the road around it. */
  patchTone: [0.62, 0.94] as const,
  /** Shortest and longest patch along the road, meters. */
  patchLength: [1.4, 4.2] as const,
  /** Narrowest and widest patch across the lane, meters. */
  patchWidth: [1, 2.4] as const,
  /** Spacing of the transverse cracks, meters, and the share of them drawn. */
  crackCell: 17,
  crackChance: 0.4,
  /** Strength of the cracks, 0 to 1. */
  crackAmount: 1,
};

/**
 * The wet road (PRD 5.3): `wet-surfaces.ts` lifts the material's `material_gloss` from the dry
 * gloss to the soaked gloss of a road; the shader reads the wetness back from it, darkens the
 * scans, and lays a film of water whose roughness falls to `film` on open asphalt and to
 * `standing` where water stands (the tire tracks, low spots, a patch's seam). Gravel and soil
 * hold the water in their grain and stay rougher.
 */
export const ROAD_WET = {
  /** `material.gloss` of the road when dry (the value `wet-surfaces.ts` keeps as dry). */
  dryGloss: 0.05,
  /** `material.gloss` when soaked. */
  soakedGloss: SOAKED.road.gloss,
  /** Roughness of the water film on open asphalt and paint. */
  film: 0.3,
  /** Roughness of standing water. */
  standing: 0.08,
  /** Roughness a soaked gravel or soil keeps at least, and the bridge planks. */
  loose: 0.5,
  plank: 0.42,
  /** How much darker water standing in the tracks makes the asphalt, on top of the soak. */
  standingDarken: 0.14,
} as const;

/** The wetness (0 dry to 1 soaked) the road material reads from its `material_gloss`. */
export function roadWetness(gloss: number): number {
  const range = ROAD_WET.soakedGloss - ROAD_WET.dryGloss;
  return Math.min(1, Math.max(0, (gloss - ROAD_WET.dryGloss) / range));
}

/** A point of the road at some wetness: its roughness and the gloss the material draws. */
export interface RoadWetLook {
  readonly roughness: number;
  readonly gloss: number;
}

/**
 * A point of the road at `wetness`, from its dry roughness. `water` (0 to 1) is how much water
 * stands there (the tire tracks and low spots); `detail` the detail code of the point
 * (`ROAD_DETAIL_CODES`, a blend on an apron). The film of water lowers the roughness to its
 * floor over the share of the surface it covers; dry, the gloss is scaled down so no surface
 * shines like plastic, soaked, the film gives its full gloss. The shader (`road-material.ts`)
 * computes the same.
 */
export function roadWetLook(
  dryRoughness: number,
  wetness: number,
  water: number,
  detail: number,
): RoadWetLook {
  const wet = Math.min(1, Math.max(0, wetness));
  const pooled = Math.min(1, Math.max(0, water)) * smoothstep(0.35, 1, wet);
  const weights = detailWeights(detail);
  const film = ROAD_WET.film + (ROAD_WET.standing - ROAD_WET.film) * pooled;
  const floor =
    weights.asphalt * film +
    (weights.gravel + weights.soil) * ROAD_WET.loose +
    weights.plank * ROAD_WET.plank;
  const coverage = wet * (0.65 + 0.35 * pooled);
  const roughness = dryRoughness + (Math.min(dryRoughness, floor) - dryRoughness) * coverage;
  return {
    roughness,
    gloss: (1 - roughness) * (DRY_GLOSS_SCALE + (1 - DRY_GLOSS_SCALE) * coverage),
  };
}

/** Dry, the scans' gloss (one minus roughness) is scaled by this. */
export const DRY_GLOSS_SCALE = 0.55;

/** The share of each detail at a detail code (one, or two neighbours on an apron). */
export function detailWeights(detail: number): Readonly<Record<RoadDetail, number>> {
  const near = (code: number) => Math.max(0, Math.min(1, 1 - Math.abs(detail - code)));
  return {
    asphalt: Math.max(0, Math.min(1, 1 - detail)),
    gravel: near(ROAD_DETAIL_CODES.gravel),
    soil: near(ROAD_DETAIL_CODES.soil),
    plank: Math.max(0, Math.min(1, detail - ROAD_DETAIL_CODES.soil)),
  };
}

function smoothstep(from: number, to: number, value: number): number {
  const t = Math.min(1, Math.max(0, (value - from) / (to - from)));
  return t * t * (3 - 2 * t);
}

/** The uniforms of the road material that do not change while the game runs. */
export function roadUniforms(quality: Quality): Record<string, number[]> {
  const scans = ROAD_SCANS.map((scan) => ({ scan, info: roadScanOf(scan) }));
  const scanUniforms: Record<string, number[]> = {};
  for (const { scan, info } of scans) {
    const look = ROAD_SCAN_LOOKS[scan];
    const name = `${scan.charAt(0).toUpperCase()}${scan.slice(1)}`;
    scanUniforms[`uRoad${name}Scan`] = [1 / info.tileMeters, look.turn, look.antiTile, look.relief];
    scanUniforms[`uRoad${name}Mean`] = [...info.mean];
  }
  return {
    ...scanUniforms,
    uRoadAsphaltTint: [...linearColor(ROAD_ASPHALT_COLOR)],
    uRoadAsphaltTone: [...ROAD_ASPHALT_TONE],
    // x: full detail (1) or the low preset (0), y: the scale of the dry gloss.
    // z, w: the darkest and lightest patch tone.
    uRoadMode: [
      quality === 'low' ? 0 : 1,
      DRY_GLOSS_SCALE,
      ROAD_WEAR.patchTone[0],
      ROAD_WEAR.patchTone[1],
    ],
    uRoadLane: [
      ROAD_LANES.halfWidth,
      ROAD_LANES.laneCenter,
      ROAD_LANES.halfGauge,
      ROAD_LANES.trackWidth,
    ],
    uRoadLaneFade: [
      ROAD_LANES.junctionFade[0],
      ROAD_LANES.junctionFade[1],
      ROAD_LANES.trackDarken,
      ROAD_WEAR.patchFrom[0],
    ],
    uRoadPatch: [
      ROAD_WEAR.patchCell,
      ROAD_WEAR.patchChance,
      ROAD_WEAR.patchLength[0],
      ROAD_WEAR.patchLength[1],
    ],
    uRoadCrack: [
      ROAD_WEAR.patchWidth[0],
      ROAD_WEAR.patchWidth[1],
      ROAD_WEAR.crackCell,
      ROAD_WEAR.crackChance,
    ],
    uRoadWet: [ROAD_WET.dryGloss, ROAD_WET.soakedGloss, ROAD_WET.film, ROAD_WET.standing],
    uRoadWetLoose: [ROAD_WET.loose, ROAD_WET.plank, ROAD_WET.standingDarken, ROAD_WEAR.crackAmount],
  };
}
