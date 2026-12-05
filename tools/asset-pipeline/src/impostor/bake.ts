import type { Document } from '@gltf-transform/core';

import { CUTOFF, mipChain, type AtlasLevel } from './atlas.ts';
import { atlasSize, frameBasis, type Vec3, type ViewLayout } from './layout.ts';
import { bakeMeshOf, boundsOf, renderView } from './rasterize.ts';

/**
 * Bakes the impostor of one model (`layout.ts`, `rasterize.ts`, `atlas.ts`): every view of the
 * layout drawn from the finest level into one atlas, with its mipmap chain, and the numbers the
 * game needs to stand the picture where the model stands. Pure.
 */

/** Samples per pixel along each side: 3 x 3 per texel of the atlas. */
export const BAKE_SAMPLES = 3;

/** The sphere is framed with this much room, so no leaf touches the edge of its view. */
export const RADIUS_MARGIN = 1.03;

/** What the game reads about an impostor (`apps/web/src/assets/impostor-data.ts`). */
export interface ImpostorMeta {
  /** Views around the vertical axis (atlas columns). */
  readonly azimuths: number;
  /** Elevation of each atlas row in degrees, lowest (top row) first. */
  readonly elevations: readonly number[];
  /** Side of one view in texels. */
  readonly frame: number;
  readonly width: number;
  readonly height: number;
  /** The sphere every view frames, in the model's frame and units. */
  readonly center: Vec3;
  readonly radius: number;
  /** The box around the finest level: `min[1]` is the trunk base. */
  readonly min: Vec3;
  readonly max: Vec3;
  /** Mean roughness of the visible surface (ORM green). */
  readonly roughness: number;
  /** The alpha the cutout keeps. */
  readonly alphaCutoff: number;
}

export interface ImpostorBake {
  readonly meta: ImpostorMeta;
  /** The atlas levels, full size first, down to 1 x 1. */
  readonly levels: readonly AtlasLevel[];
  /**
   * The emitted light's atlas levels (its `albedo` plane: linear RGB with the same coverage), or
   * undefined when no texel of any view emits more than `EMISSIVE_FLOOR`: the game then lights
   * nothing at night and no texture is written.
   */
  readonly emissive: readonly AtlasLevel[] | undefined;
}

/** Emission below this (linear, per channel) counts as none: 1 step of an 8 bit texel. */
export const EMISSIVE_FLOOR = 1 / 255;

function round(value: number, digits = 4): number {
  const scale = 10 ** digits;
  return Math.round(value * scale) / scale;
}

export function bakeImpostor(
  document: Document,
  layout: ViewLayout,
  samples: number = BAKE_SAMPLES,
): ImpostorBake {
  const mesh = bakeMeshOf(document);
  const bounds = boundsOf(mesh);
  const radius = bounds.radius * RADIUS_MARGIN;
  const { width, height } = atlasSize(layout);
  const base: AtlasLevel = {
    width,
    height,
    albedo: new Float32Array(width * height * 4),
    normal: new Float32Array(width * height * 4),
  };
  const glow: AtlasLevel = {
    width,
    height,
    albedo: new Float32Array(width * height * 4),
    normal: new Float32Array(width * height * 4),
  };
  let emits = false;
  let roughSum = 0;
  let roughSamples = 0;
  for (let row = 0; row < layout.elevations.length; row += 1) {
    for (let azimuth = 0; azimuth < layout.azimuths; azimuth += 1) {
      const view = renderView(
        mesh,
        frameBasis(layout, azimuth, row),
        bounds.center,
        radius,
        layout.frame,
        samples,
      );
      roughSum += view.roughness.sum;
      roughSamples += view.roughness.samples;
      for (let y = 0; y < layout.frame; y += 1) {
        const from = y * layout.frame * 4;
        const to = ((row * layout.frame + y) * width + azimuth * layout.frame) * 4;
        base.albedo.set(view.albedo.subarray(from, from + layout.frame * 4), to);
        base.normal.set(view.normal.subarray(from, from + layout.frame * 4), to);
        glow.albedo.set(view.emissive.subarray(from, from + layout.frame * 4), to);
      }
      if (!emits) {
        emits = view.emissive.some((value, index) => index % 4 !== 3 && value > EMISSIVE_FLOOR);
      }
    }
  }
  return {
    meta: {
      azimuths: layout.azimuths,
      elevations: [...layout.elevations],
      frame: layout.frame,
      width,
      height,
      center: [round(bounds.center[0]), round(bounds.center[1]), round(bounds.center[2])],
      radius: round(radius),
      min: [round(bounds.min[0]), round(bounds.min[1]), round(bounds.min[2])],
      max: [round(bounds.max[0]), round(bounds.max[1]), round(bounds.max[2])],
      roughness: round(roughSamples === 0 ? 1 : roughSum / roughSamples, 3),
      alphaCutoff: CUTOFF,
    },
    levels: mipChain(base, layout.frame),
    emissive: emits ? mipChain(glow, layout.frame) : undefined,
  };
}
