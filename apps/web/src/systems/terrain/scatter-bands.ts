import { shadowCastDistance, type QualityPreset } from '../quality.ts';
import type { ScatterKind } from './scatter.ts';

/**
 * How the region draws its scattered trees, bushes, and rocks at each distance (ADR 0003, PRD 19
 * frame budget): in bands around the camera, each one instanced batch of one model. Close by a
 * prop shows its asset's finest level, a little farther its coarser level, and beyond the first
 * distance of the quality preset the cheap placeholder; shadows come only from the bands near
 * enough for the sun's shadow map to show them. Measured at the Quarry Lake fishing spot, drawing
 * every prop at its finest level cost about 1.86 million triangles on medium; the bands keep the
 * region's props near a tenth of that. Pure: the scatter field builds its batches from this.
 *
 * The props of the finite bands are sorted into them on the processor, each prop into exactly
 * one band by its distance, whenever the camera has moved `BAND_REFRESH_METERS`, so a prop
 * changes its level at those moments, as the placements of a location do. An endless band holds
 * every prop of the loaded chunks and is refilled only when chunks come or go; where it begins,
 * the graphics card switches between it and the finite bands exactly at the distance
 * (`createBandMaterial` in `scenes/world/instancing.ts`), so the near levels never pop in over
 * the far placeholders. For that the last finite band also holds the props up to
 * `BAND_MARGIN_METERS` past its end.
 */

/** The model a band draws: the asset's finest or coarser level, or a placeholder level. */
export type BandModel = 'fine' | 'coarse' | 'placeholder' | 'far';

export interface ScatterBand {
  readonly model: BandModel;
  /** The band draws the props at least this far from the camera, in meters. */
  readonly from: number;
  /** And nearer than this; `Infinity` for every prop of the loaded chunks. */
  readonly to: number;
  /** True when the props of the band cast shadows. */
  readonly cast: boolean;
}

/** The finest level of an asset shows within this share of the preset's first LOD distance. */
export const FINE_SHARE = 0.3;
/** The finite bands are refilled after the camera has moved this far. */
export const BAND_REFRESH_METERS = 4;
/** The last finite band holds the props this far past its end, so none is missing between refills. */
export const BAND_MARGIN_METERS = BAND_REFRESH_METERS + 1;

/**
 * What lies beyond a kind's near bands: trees fall back to the cheap far placeholder as far as
 * the land is loaded, bushes and small rocks to the placeholder up to the second LOD distance
 * and then vanish into the grass, and large rocks keep their coarser level up to the second LOD
 * distance (where the fog begins) and the placeholder beyond, as far as the land is loaded.
 */
type Tail = 'trees' | 'small' | 'large';

const TAILS: Readonly<Record<ScatterKind, Tail>> = {
  broadleaf: 'trees',
  conifer: 'trees',
  palm: 'trees',
  bush: 'small',
  rockSmall: 'small',
  rockLarge: 'large',
};

/** Kinds tall enough for their shadows to count; bushes and small stones rely on baked shading. */
const CASTS: Readonly<Record<ScatterKind, boolean>> = {
  broadleaf: true,
  conifer: true,
  palm: true,
  bush: false,
  rockSmall: false,
  rockLarge: true,
};

/**
 * The bands of a kind on a preset, nearest first, with no gap and no overlap between them.
 *
 * @param assetLevels How many levels of the kind's asset are loaded: 0 while it has no file
 *   (the placeholder stands in), 1, or 2 and more (finest and coarser).
 */
export function scatterBands(
  kind: ScatterKind,
  preset: QualityPreset,
  assetLevels: number,
): readonly ScatterBand[] {
  const [first, second] = preset.lodDistances;
  const tail = TAILS[kind];
  const cast = CASTS[kind] ? shadowCastDistance(preset) : 0;
  const fine = first * FINE_SHARE;
  const bands: ScatterBand[] = [];
  const add = (model: BandModel, from: number, to: number) => {
    if (to <= from) return;
    // A band is split where shadows stop, so the shadow pass draws only the near part.
    if (cast > from && cast < to) {
      bands.push({ model, from, to: cast, cast: true });
      bands.push({ model, from: cast, to, cast: false });
      return;
    }
    bands.push({ model, from, to, cast: cast >= to });
  };
  const near: BandModel = assetLevels === 0 ? 'placeholder' : 'fine';
  const middle: BandModel = assetLevels === 0 ? 'placeholder' : 'coarse';
  if (assetLevels >= 2) {
    add('fine', 0, fine);
    add('coarse', fine, first);
  } else {
    add(near, 0, first);
  }
  if (tail === 'trees') add('far', first, Infinity);
  else if (tail === 'small') add('placeholder', first, second);
  else {
    add(middle, first, second);
    add('placeholder', second, Infinity);
  }
  // Neighbours that draw the same model in the same way are one band.
  const merged: ScatterBand[] = [];
  for (const band of bands) {
    const last = merged.at(-1);
    if (last?.model === band.model && last.cast === band.cast) {
      merged[merged.length - 1] = { ...last, to: band.to };
    } else {
      merged.push(band);
    }
  }
  return merged;
}

/** Which props a band's batch holds, and where the graphics card draws them. */
export interface BandFill {
  /** The batch holds the props at least this far from the camera at the last refill... */
  readonly holdFrom: number;
  /** ...and nearer than this; `Infinity` for every prop of the loaded chunks. */
  readonly holdTo: number;
  /** The graphics card draws the props of the batch at least this far from the camera now... */
  readonly drawFrom: number;
  /** ...and nearer than this. */
  readonly drawTo: number;
}

/** How each band of a kind is filled and drawn, in the order of `bands`. */
export function bandFills(bands: readonly ScatterBand[]): readonly BandFill[] {
  const endless = bands.find((band) => band.to === Infinity)?.from;
  const finite = bands.filter((band) => band.to !== Infinity);
  const last = finite.at(-1);
  return bands.map((band): BandFill => {
    if (band.to === Infinity) {
      return { holdFrom: 0, holdTo: Infinity, drawFrom: band.from, drawTo: Infinity };
    }
    if (endless === undefined) {
      return { holdFrom: band.from, holdTo: band.to, drawFrom: 0, drawTo: Infinity };
    }
    return {
      holdFrom: band.from,
      holdTo: band === last ? band.to + BAND_MARGIN_METERS : band.to,
      drawFrom: 0,
      drawTo: endless,
    };
  });
}

/** True when a prop `distance` meters from the camera at the last refill belongs in a batch. */
export function fillHolds(fill: BandFill, distance: number): boolean {
  return distance >= fill.holdFrom && distance < fill.holdTo;
}
