/**
 * Colors as plain numbers, without three, so that pure modules can shade terrain and sky.
 * Palettes are written as sRGB hex values (like CSS); three expects vertex colors and light
 * colors in linear space, so `linearOf` converts once per palette entry.
 */

/** A color as three channels in [0, 1]. */
export type Rgb = readonly [number, number, number];

function channelToLinear(value: number): number {
  return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
}

function channelToSrgb(value: number): number {
  return value <= 0.0031308 ? value * 12.92 : 1.055 * value ** (1 / 2.4) - 0.055;
}

/** The sRGB channels of a hex color, `0x7c9c58`. */
export function srgbOf(hex: number): Rgb {
  return [((hex >> 16) & 0xff) / 255, ((hex >> 8) & 0xff) / 255, (hex & 0xff) / 255];
}

/** The linear channels of an sRGB hex color: what vertex colors and uniforms hold. */
export function linearOf(hex: number): Rgb {
  const [r, g, b] = srgbOf(hex);
  return [channelToLinear(r), channelToLinear(g), channelToLinear(b)];
}

/** The sRGB hex color of linear channels: what the screen shows for a color. */
export function hexOfLinear(color: Rgb): number {
  const byte = (value: number) => Math.round(Math.min(1, Math.max(0, channelToSrgb(value))) * 255);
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
