/**
 * Color helpers (ADR 0010). three.js with color management took CSS colors as sRGB and lit in
 * linear space. PlayCanvas does the same for material, light, fog, and clear colors: they are
 * given in sRGB (`new Color().fromString('#7c9c58')`) and converted by the engine. Only data the
 * engine does not convert, such as vertex colors or the radiance of a generated environment
 * map, needs these. Pure: the terrain and sky code of `systems/` uses them too.
 */

/** One sRGB channel (0 to 1) in linear light. */
export function srgbToLinear(channel: number): number {
  return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
}

/** One linear channel (0 to 1) in sRGB, the inverse of `srgbToLinear`. */
export function linearToSrgb(channel: number): number {
  return channel <= 0.003_130_8 ? channel * 12.92 : 1.055 * channel ** (1 / 2.4) - 0.055;
}

/** A `#rrggbb` or `#rgb` color as sRGB channels from 0 to 1. Throws for anything else. */
export function parseHexColor(hex: string): readonly [number, number, number] {
  const match = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(hex);
  const digits = match?.[1];
  if (digits === undefined) throw new RangeError(`${hex} is not a #rrggbb color.`);
  const full =
    digits.length === 3
      ? digits
          .split('')
          .map((digit) => digit + digit)
          .join('')
      : digits;
  const value = Number.parseInt(full, 16);
  return [((value >> 16) & 255) / 255, ((value >> 8) & 255) / 255, (value & 255) / 255];
}

/** A `#rrggbb` color in linear light, as three's `Color` holds it with color management on. */
export function linearColor(hex: string): readonly [number, number, number] {
  const [r, g, b] = parseHexColor(hex);
  return [srgbToLinear(r), srgbToLinear(g), srgbToLinear(b)];
}
