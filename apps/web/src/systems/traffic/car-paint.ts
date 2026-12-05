import type { TrafficModelId } from './car-models.ts';

/**
 * The body paint of the ambient cars (presentation only). The three models bake their paint into
 * one texture atlas with the glass, tyres, trim, and lamps, so a car is repainted in its shader:
 * texels close in hue to the model's factory paint (`FACTORY_PAINT`) take a colour of the palette
 * at the same brightness, keeping their dirt, chips, and shading; everything of another hue
 * (glass, tyres, black trim, chrome, lamp lenses, wood, primer) keeps its colour
 * (`entities/traffic/car-paint.ts`). The palette is the common real car colours, weighted
 * roughly as streets show them, with the factory paint as one of the choices. Pure.
 */

/** The factory paint of each model, sRGB hex, from its asset script (`paint` base). */
export const FACTORY_PAINT: Readonly<Record<TrafficModelId, string>> = {
  'ambient-car-1': '93A3AE',
  'ambient-car-2': 'E6D2AE',
  'ambient-car-3': '8DB291',
};

export interface PaintChoice {
  readonly name: string;
  /** sRGB hex of the new paint; undefined keeps the factory paint. */
  readonly hex: string | undefined;
  readonly weight: number;
}

export const PAINT_PALETTE: readonly PaintChoice[] = [
  { name: 'factory', hex: undefined, weight: 0.1 },
  { name: 'white', hex: 'E4E3DE', weight: 0.17 },
  { name: 'silver', hex: 'A7ABAE', weight: 0.13 },
  { name: 'grey', hex: '676B70', weight: 0.11 },
  { name: 'black', hex: '1E1F22', weight: 0.12 },
  { name: 'navy', hex: '23375A', weight: 0.08 },
  { name: 'red', hex: 'A2262A', weight: 0.07 },
  { name: 'maroon', hex: '6A2024', weight: 0.05 },
  { name: 'green', hex: '34503A', weight: 0.05 },
  { name: 'beige', hex: 'C8B791', weight: 0.06 },
  { name: 'sky', hex: '7393B2', weight: 0.06 },
];

/** A weighted pick of the palette, never `avoid` (the paint of the car ahead) when possible. */
export function pickPaint(random: () => number, avoid?: number): number {
  let total = 0;
  for (const [index, choice] of PAINT_PALETTE.entries()) {
    if (index !== avoid) total += choice.weight;
  }
  let roll = random() * total;
  for (const [index, choice] of PAINT_PALETTE.entries()) {
    if (index === avoid) continue;
    roll -= choice.weight;
    if (roll < 0) return index;
  }
  return PAINT_PALETTE.length - 1;
}

/** One sRGB channel (0 to 1) in linear light. */
function linear(channel: number): number {
  return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
}

/** A hex colour in linear light, as the shader works in it. */
export function linearRgb(hex: string): [number, number, number] {
  const value = Number.parseInt(hex, 16);
  return [
    linear(((value >> 16) & 0xff) / 255),
    linear(((value >> 8) & 0xff) / 255),
    linear((value & 0xff) / 255),
  ];
}

/** How far a texel's hue lies from the factory paint before it stops being paint, both ends. */
export const PAINT_KEY_NEAR = 0.035;
export const PAINT_KEY_FAR = 0.06;
/** The brightness, relative to the factory paint, that still counts as paint (soft ends). */
export const PAINT_DARKEST: readonly [number, number] = [0.3, 0.5];
export const PAINT_BRIGHTEST: readonly [number, number] = [1.5, 1.9];

function smoothstep(edge0: number, edge1: number, value: number): number {
  const t = Math.min(1, Math.max(0, (value - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

/**
 * The repaint of one linear texel `color` of a car whose factory paint is `base` with `target`:
 * the shader's sum (`entities/traffic/car-paint.ts`), for the tests. `t` is the texel's
 * brightness along the paint, `rest` what differs from it (dirt, chips, other parts).
 */
export function repaint(
  color: readonly [number, number, number],
  base: readonly [number, number, number],
  target: readonly [number, number, number],
): [number, number, number] {
  const [r, g, b] = color;
  const [pr, pg, pb] = base;
  const t = (r * pr + g * pg + b * pb) / (pr * pr + pg * pg + pb * pb);
  const rest = [r - t * pr, g - t * pg, b - t * pb] as const;
  const restLength = Math.hypot(rest[0], rest[1], rest[2]);
  const away = restLength / Math.max(Math.hypot(r, g, b), 1e-4);
  const key =
    (1 - smoothstep(PAINT_KEY_NEAR, PAINT_KEY_FAR, away)) *
    smoothstep(PAINT_DARKEST[0], PAINT_DARKEST[1], t) *
    (1 - smoothstep(PAINT_BRIGHTEST[0], PAINT_BRIGHTEST[1], t));
  // Dirt keeps its strength relative to the new paint's.
  const scale = Math.min(
    1,
    Math.max(0.25, Math.hypot(target[0], target[1], target[2]) / Math.hypot(pr, pg, pb)),
  );
  return [0, 1, 2].map((channel) => {
    const from = color[channel] ?? 0;
    const to = Math.max(0, t * (target[channel] ?? 0) + (rest[channel] ?? 0) * scale);
    return from + (to - from) * key;
  }) as [number, number, number];
}
