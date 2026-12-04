import type { Rgb, SkyLook } from '../../systems/time-of-day/sky-look.ts';

/**
 * The light of the fishing view, following the sky of the world (the hour and the weather): the
 * world itself is paused while the view shows, so the view reads the same look the sky rig
 * would (`skyLookAt`) and turns it into its own simple light. In clear daylight it keeps the
 * lake's palette sky and the light it always had; toward dusk, at night, and under clouds the
 * background becomes the sky of the world, and the sun and the ambient light dim and take its
 * color. Presentation only: the look comes from the public clock and weather, never from
 * anything confidential.
 */

/** The view's sun in full daylight, in three's units (as before the view followed the sky). */
export const LAKE_SUN_INTENSITY = 1.8;
/** The view's ambient light in full daylight, in three's units. */
export const LAKE_AMBIENT_INTENSITY = 1.5;
/** The sky look's sun and hemisphere at midday under a clear sky (`sky-look.ts`). */
const LOOK_SUN_DAY = 2.4;
const LOOK_HEMISPHERE_DAY = 1.1;
/** How much of the hemisphere's sky color tints the ambient light. */
const AMBIENT_TINT = 0.3;
/** The ambient light never drops under this share of the day's: the grid stays readable. */
const AMBIENT_FLOOR = 0.35;

export interface LakeLight {
  /** The color behind the scene, sRGB 0 to 1. */
  readonly clear: Rgb;
  readonly sunColor: Rgb;
  /** In three's units (`lightIntensity` converts them). */
  sunIntensity: number;
  /** The ambient light's color times its strength, in linear light. */
  readonly ambient: Rgb;
}

export function createLakeLight(): LakeLight {
  return { clear: [0, 0, 0], sunColor: [1, 1, 1], sunIntensity: 0, ambient: [0, 0, 0] };
}

function smoothstep(edge0: number, edge1: number, value: number): number {
  const t = Math.min(1, Math.max(0, (value - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

/** `#rrggbb` as sRGB 0 to 1. */
export function rgbOfHex(hex: string): Rgb {
  const value = Number.parseInt(hex.replace('#', ''), 16);
  return [((value >> 16) & 0xff) / 255, ((value >> 8) & 0xff) / 255, (value & 0xff) / 255];
}

/** How far the background leaves the palette sky for the world's: 0 in clear day, 1 at night. */
export function skyShare(look: Readonly<SkyLook>): number {
  const dark = 1 - smoothstep(-6, 12, look.sunElevation);
  return Math.min(1, Math.max(dark, 0.85 * look.overcast));
}

/** Writes the view's light for `look` into `out`, over the lake's palette sky. */
export function lakeLightInto(
  look: Readonly<SkyLook>,
  paletteSky: Readonly<Rgb>,
  out: LakeLight,
): LakeLight {
  const share = skyShare(look);
  for (let channel = 0; channel < 3; channel += 1) {
    const from = paletteSky[channel] ?? 0;
    out.clear[channel] = from + ((look.skyColor[channel] ?? 0) - from) * share;
    out.sunColor[channel] = look.lightColor[channel] ?? 1;
  }
  out.sunIntensity = LAKE_SUN_INTENSITY * Math.min(1, look.lightIntensity / LOOK_SUN_DAY);
  const strength =
    (LAKE_AMBIENT_INTENSITY / Math.PI) *
    Math.max(AMBIENT_FLOOR, Math.min(1, look.hemisphereIntensity / LOOK_HEMISPHERE_DAY));
  const brightest = Math.max(...look.hemisphereSky, 1e-6);
  for (let channel = 0; channel < 3; channel += 1) {
    const tint = (look.hemisphereSky[channel] ?? 0) / brightest;
    out.ambient[channel] = strength * (1 + (tint - 1) * AMBIENT_TINT);
  }
  return out;
}
