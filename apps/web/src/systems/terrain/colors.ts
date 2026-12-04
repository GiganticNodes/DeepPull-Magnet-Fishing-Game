import { linearToSrgb, srgbToLinear } from '../../engine/math/color.ts';

/**
 * Colors as plain numbers, without the engine, so that pure modules can shade terrain and sky.
 * Palettes are written as sRGB hex values (like CSS); vertex colors and the generated
 * environment are linear, so `linearOf` converts once per palette entry. The channel
 * conversions are the engine's pure ones (`engine/math/color.ts`).
 */

/** A color as three channels in [0, 1]. */
export type Rgb = readonly [number, number, number];

/** The sRGB channels of a hex color, `0x7c9c58`. */
export function srgbOf(hex: number): Rgb {
  return [((hex >> 16) & 0xff) / 255, ((hex >> 8) & 0xff) / 255, (hex & 0xff) / 255];
}

/** The linear channels of an sRGB hex color: what vertex colors and uniforms hold. */
export function linearOf(hex: number): Rgb {
  const [r, g, b] = srgbOf(hex);
  return [srgbToLinear(r), srgbToLinear(g), srgbToLinear(b)];
}

/** The sRGB hex color of linear channels: what the screen shows for a color. */
export function hexOfLinear(color: Rgb): number {
  const byte = (value: number) => Math.round(Math.min(1, Math.max(0, linearToSrgb(value))) * 255);
  return (byte(color[0]) << 16) | (byte(color[1]) << 8) | byte(color[2]);
}

/** A writable color, for loops that must not allocate. */
export type MutableRgb = [number, number, number];

/** Writes the mix of two colors into `out` and returns it. */
export function mixInto(out: MutableRgb, from: Rgb, to: Rgb, t: number): MutableRgb {
  out[0] = from[0] + (to[0] - from[0]) * t;
  out[1] = from[1] + (to[1] - from[1]) * t;
  out[2] = from[2] + (to[2] - from[2]) * t;
  return out;
}
