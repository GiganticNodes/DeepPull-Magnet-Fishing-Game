import { shadowCastDistance, type QualityPreset } from '../quality.ts';
import type { ScatterKind } from './scatter.ts';

/**
 * How the region draws its scattered trees, bushes, and rocks at each distance (ADR 0003, PRD 19
 * frame budget): in bands around the camera, each one instanced batch of one model. Close by a
 * prop shows its asset's finest level, a little farther its coarser level, and beyond the first
 * distance of the quality preset a tree is its impostor (a picture baked from the model) and a
 * bush or a rock its cheap placeholder; shadows come only from the bands near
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
 * `BAND_MARGIN_METERS` past its end. Trees do not switch at once: their impostor band begins a
 * little earlier, and over that crossfade both are drawn through complementary screen doors.
 */

/**
 * The model a band draws: the asset's finest or coarser level, the placeholder (only while a
 * kind has no asset file), or the impostor of a tree (`scenes/world/impostor/`).
 */
export type BandModel = 'fine' | 'coarse' | 'placeholder' | 'impostor';

export interface ScatterBand {
  readonly model: BandModel;
  /** The band draws the props at least this far from the camera, in meters. */
  readonly from: number;
  /** And nearer than this; `Infinity` for every prop of the loaded chunks. */
  readonly to: number;
  /** True when the props of the band cast shadows. */
  readonly cast: boolean;
  /**
   * An impostor band is drawn from here already, fading in while the levels before it fade out
   * (the crossfade, `treeCrossfade`), and alone from `from` on.
   */
  readonly fadeFrom?: number;
}

/** The finest level of an asset shows within this share of the preset's first LOD distance. */
export const FINE_SHARE = 0.3;
/** The finite bands are refilled after the camera has moved this far. */
export const BAND_REFRESH_METERS = 4;
/** The last finite band holds the props this far past its end, so none is missing between refills. */
export const BAND_MARGIN_METERS = BAND_REFRESH_METERS + 1;

/** The share of the first LOD distance over which near trees crossfade into their impostors. */
export const IMPOSTOR_FADE_SHARE = 0.25;

/** Far trees beyond the near density: this many times the preset's density, at most all. */
export const FAR_DENSITY_BOOST = 1.5;

/**
 * Where near trees crossfade into their impostors: from a quarter before the first LOD distance
 * to it (medium 37.5 to 50 m). The bake's 256 texel views hold about 19 texels per meter of a
 * tree, near the screen's own at that distance on a 1080 pixel high view, and ending the near
 * levels at the first distance keeps their triangles where they were.
 */
export function treeCrossfade(preset: QualityPreset): {
  readonly from: number;
  readonly to: number;
} {
  const [first] = preset.lodDistances;
  return { from: first * (1 - IMPOSTOR_FADE_SHARE), to: first };
}

/**
 * The fuller far forest: impostors cost two triangles, so from where the fog begins the far band
 * also draws the trees the preset's density leaves out near the camera (up to
 * `FAR_DENSITY_BOOST` times it). They grow in over half the first LOD distance instead of
 * fading through the screen door: a door against the open ground shows as stippled ghosts,
 * while a tree growing inside the haze is barely seen. They are the same seeded props, so every
 * scatter rule (biomes, roads, lots, the spacing of trunks) still holds. On high the density is
 * already full, so there are none.
 */
export function fullerForest(preset: QualityPreset): {
  readonly density: number;
  readonly from: number;
  readonly width: number;
} {
  const [first] = preset.lodDistances;
  return {
    density: Math.min(1, preset.propDensity * FAR_DENSITY_BOOST),
    from: Math.max(first, preset.fogNear),
    width: first * 0.5,
  };
}

/**
 * What lies beyond a kind's near bands: trees go over to their impostors as far as the land is
 * loaded (without an impostor, their coarser level reaches the second LOD distance and they end
 * there), bushes and small rocks to the placeholder up to the second LOD distance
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
 * @param impostor True when the kind's impostor is loaded (trees with an asset only).
 */
export function scatterBands(
  kind: ScatterKind,
  preset: QualityPreset,
  assetLevels: number,
  impostor = false,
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
  if (tail === 'trees') {
    if (impostor && assetLevels > 0) {
      const fade = treeCrossfade(preset);
      bands.push({
        model: 'impostor',
        from: first,
        to: Infinity,
        cast: false,
        fadeFrom: fade.from,
      });
    } else {
      add(middle, first, second);
    }
  } else if (tail === 'small') add('placeholder', first, second);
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
  /**
   * The crossfade with an impostor band: an impostor band fades in, a near band fades out, from
   * `from` over `width` meters. Absent where nothing crossfades.
   */
  readonly fade?: { readonly from: number; readonly width: number };
}

/** How each band of a kind is filled and drawn, in the order of `bands`. */
export function bandFills(bands: readonly ScatterBand[]): readonly BandFill[] {
  const endlessBand = bands.find((band) => band.to === Infinity);
  const endless = endlessBand?.from;
  const fadeFrom = endlessBand?.fadeFrom;
  const fade =
    endless === undefined || fadeFrom === undefined
      ? undefined
      : { from: fadeFrom, width: endless - fadeFrom };
  const finite = bands.filter((band) => band.to !== Infinity);
  const last = finite.at(-1);
  return bands.map((band): BandFill => {
    if (band.to === Infinity) {
      return {
        holdFrom: 0,
        holdTo: Infinity,
        drawFrom: fade?.from ?? band.from,
        drawTo: Infinity,
        ...(fade === undefined ? {} : { fade }),
      };
    }
    if (endless === undefined) {
      return { holdFrom: band.from, holdTo: band.to, drawFrom: 0, drawTo: Infinity };
    }
    return {
      holdFrom: band.from,
      holdTo: band === last ? band.to + BAND_MARGIN_METERS : band.to,
      drawFrom: 0,
      drawTo: endless,
      // Only the bands that reach into the crossfade fade out.
      ...(fade === undefined || band.to <= fade.from ? {} : { fade }),
    };
  });
}

/** True when a prop `distance` meters from the camera at the last refill belongs in a batch. */
export function fillHolds(fill: BandFill, distance: number): boolean {
  return distance >= fill.holdFrom && distance < fill.holdTo;
}
