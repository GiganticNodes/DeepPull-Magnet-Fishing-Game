import type { Quality } from '../../systems/quality.ts';

/**
 * The look of every water surface of the game (bug 35, ADR 0007 grounded realism), as plain
 * numbers. The water shader (`water-material.ts`) mirrors the functions here: the Fresnel term,
 * the light the water body takes from the sky, and how the lakebed fades into the water's own
 * color with depth. Pure: no engine, no React.
 *
 * Colors here are display colors (`#rrggbb` as seen on screen at a clear midday): the water is
 * composed after tone mapping, where the picture of the scene behind it already lives.
 */

/** The kinds of water: each surface takes one, and with it its color, clarity, and motion. */
export type WaterStyleId = 'pond' | 'lake' | 'river' | 'creek' | 'quarry';

/** How the shore around a surface is shaped, for the reflection of its trees or walls. */
export type BasinKind = 'round' | 'channel';

export interface WaterStyle {
  /** The color of deep water at a clear midday, as seen on screen. */
  readonly deep: string;
  /**
   * How much of each color channel a meter of water swallows (per meter, red, green, blue):
   * higher is murkier. Clear quarry water lets the bed show meters deep; the muddy pond hides
   * it within half a meter.
   */
  readonly absorption: readonly [number, number, number];
  /** Side of the large and the small wave tiles, in meters. */
  readonly waveTiles: readonly [number, number];
  /** How strongly the waves bend the surface: 0 is a mirror. */
  readonly waveStrength: number;
  /** How fast the water flows along its channel, in meters per second (0 for still water). */
  readonly flowSpeed: number;
  /** How fast the wave layers of still water drift in the breeze, in meters per second. */
  readonly drift: number;
  /** The color of the trees, walls, or rock of the shore in the reflection, at midday. */
  readonly shore: string;
  /** How high the shore's trees or walls stand above the water, in meters. */
  readonly shoreHeight: number;
  /** How far behind the water's edge they stand, in meters. */
  readonly shoreSetback: number;
  /** Depth over which the water fades in at the shore, in meters. */
  readonly softEdge: number;
  /** How much foam gathers at the shore and around what stands in the water, 0 to 1. */
  readonly foam: number;
  /** How far the waves bend what is seen through the water, as a share of the screen. */
  readonly refraction: number;
  /** Reflectance of the water seen straight down (Schlick's F0); water is about 0.02. */
  readonly f0: number;
  /** How glossy the surface is, 0 to 1: still water is near a mirror, a river less so. */
  readonly gloss: number;
}

/**
 * The waters, from the developer's brief: the small pond calmer and muddier, the rivers faster
 * along their direction, the quarry clear and deep.
 */
export const WATER_STYLES: Readonly<Record<WaterStyleId, WaterStyle>> = {
  pond: {
    deep: '#33442f',
    absorption: [1.6, 1.15, 1.05],
    waveTiles: [9, 2.6],
    waveStrength: 0.14,
    flowSpeed: 0,
    drift: 0.05,
    shore: '#34452b',
    shoreHeight: 12,
    shoreSetback: 7,
    softEdge: 0.18,
    foam: 0.35,
    refraction: 0.018,
    f0: 0.02,
    gloss: 0.93,
  },
  lake: {
    deep: '#1d3634',
    absorption: [0.95, 0.5, 0.48],
    waveTiles: [12, 3.2],
    waveStrength: 0.2,
    flowSpeed: 0,
    drift: 0.09,
    shore: '#25371f',
    shoreHeight: 17,
    shoreSetback: 9,
    softEdge: 0.22,
    foam: 0.4,
    refraction: 0.022,
    f0: 0.02,
    gloss: 0.92,
  },
  river: {
    deep: '#2a3833',
    absorption: [1.2, 0.85, 0.8],
    waveTiles: [8, 2.2],
    waveStrength: 0.26,
    flowSpeed: 0.55,
    drift: 0.04,
    shore: '#4d4a44',
    shoreHeight: 9,
    shoreSetback: 4,
    softEdge: 0.15,
    foam: 0.45,
    refraction: 0.02,
    f0: 0.02,
    gloss: 0.9,
  },
  creek: {
    deep: '#2b3a2c',
    absorption: [1.35, 0.95, 0.9],
    waveTiles: [5, 1.6],
    waveStrength: 0.32,
    flowSpeed: 0.85,
    drift: 0.03,
    shore: '#33452a',
    shoreHeight: 8,
    shoreSetback: 3,
    softEdge: 0.12,
    foam: 0.55,
    refraction: 0.02,
    f0: 0.02,
    gloss: 0.89,
  },
  quarry: {
    deep: '#123a45',
    absorption: [0.55, 0.2, 0.16],
    waveTiles: [14, 3.6],
    waveStrength: 0.18,
    flowSpeed: 0,
    drift: 0.08,
    shore: '#5d574f',
    shoreHeight: 14,
    shoreSetback: 5,
    softEdge: 0.25,
    foam: 0.3,
    refraction: 0.026,
    f0: 0.02,
    gloss: 0.93,
  },
};

/** The style of a location's water, by its slug; the lakes as the brief describes them. */
export function styleOfLocation(slug: string): WaterStyleId {
  switch (slug) {
    case 'village-pond':
      return 'pond';
    case 'forest-lake':
      return 'lake';
    case 'city-river':
      return 'river';
    case 'bridge-creek':
      return 'creek';
    case 'quarry-lake':
      return 'quarry';
    default:
      return 'lake';
  }
}

/** The style of a region placeholder lake, by lake id (1 to 4). */
export function styleOfLake(lakeId: number): WaterStyleId {
  return (['pond', 'lake', 'river', 'quarry'] as const)[lakeId - 1] ?? 'lake';
}

// The quality presets.

/** What the water does on a quality preset. */
export interface WaterTier {
  /**
   * True when the camera keeps a copy of the scene's color and depth for the water: depth
   * colour, see-through shallows, refraction, a soft shore, foam where things meet the water,
   * the screen-space reflection, and the wet band of the shore. Without it the water is one
   * colour seen through a little, with the reflection of the sky and the shore's tree line.
   */
  readonly sceneMaps: boolean;
  /** Steps of the screen-space reflection march; 0 leaves only the sky and tree line. */
  readonly reflectionSteps: number;
  /** Refinement steps of a reflection hit (a binary search between the last two steps). */
  readonly reflectionRefine: number;
  /** Wave layers sampled per pixel: 2, or 3 with the broad swell. */
  readonly waveLayers: 2 | 3;
  /** Ripple rings (posts, reeds, animals, the swimmer, the magnet) the shader takes. */
  readonly ripples: number;
  /** Layers of the procedural rain rings; 0 turns them off. */
  readonly rainLayers: 0 | 1 | 2;
  /** True when the shore gets its wet band (needs the scene maps). */
  readonly wetBand: boolean;
}

/** The water on each preset: low keeps cheap fallbacks, medium and high read the scene. */
export const WATER_TIERS: Readonly<Record<Quality, WaterTier>> = {
  low: {
    sceneMaps: false,
    reflectionSteps: 0,
    reflectionRefine: 0,
    waveLayers: 2,
    ripples: 8,
    rainLayers: 1,
    wetBand: false,
  },
  medium: {
    sceneMaps: true,
    reflectionSteps: 14,
    reflectionRefine: 0,
    waveLayers: 2,
    ripples: 16,
    rainLayers: 2,
    wetBand: true,
  },
  high: {
    sceneMaps: true,
    reflectionSteps: 28,
    reflectionRefine: 4,
    waveLayers: 3,
    ripples: 24,
    rainLayers: 2,
    wetBand: true,
  },
};

/**
 * The tier a surface draws with: the preset's own while the camera keeps the scene maps (it is
 * near enough to water), else the low one, which needs none of them.
 */
export function tierOf(quality: Quality, sceneMapsOn: boolean): Quality {
  return WATER_TIERS[quality].sceneMaps && !sceneMapsOn ? 'low' : quality;
}

/** The camera asks for the scene maps within this distance of a water surface, in meters. */
/** The swell layer of the high preset is this many times the large wave layer's tile. */
export const SWELL_SCALE = 3.1;

export const SCENE_MAPS_REACH = 240;
/** It lets them go only this much farther away again, so it never flickers at the edge. */
export const SCENE_MAPS_RELEASE = 40;

/** Whether the camera keeps the scene maps, given the distance to the nearest water. */
export function wantsSceneMaps(quality: Quality, nearestWater: number, keeping: boolean): boolean {
  if (!WATER_TIERS[quality].sceneMaps) return false;
  const reach = keeping ? SCENE_MAPS_REACH + SCENE_MAPS_RELEASE : SCENE_MAPS_REACH;
  return nearestWater <= reach;
}

// The optics, mirrored by the shader.

/** Schlick's Fresnel: the share of light the surface reflects at `cosine` from its normal. */
export function fresnel(cosine: number, f0: number): number {
  const c = Math.min(1, Math.max(0, cosine));
  return f0 + (1 - f0) * (1 - c) ** 5;
}

export type Rgb = readonly [number, number, number];

/** The share of each channel that crosses `meters` of water with `absorption` per meter. */
export function transmittance(meters: number, absorption: Rgb): [number, number, number] {
  const d = Math.max(0, meters);
  return [Math.exp(-absorption[0] * d), Math.exp(-absorption[1] * d), Math.exp(-absorption[2] * d)];
}

/**
 * What is seen through the water: the bed `bed` under `meters` of water, faded into the water's
 * own color `deep` channel by channel (Beer and Lambert: the bed's light is swallowed and the
 * water's scattered light takes its place). Shallows show the bed, deep water its own color.
 */
export function depthColor(bed: Rgb, deep: Rgb, meters: number, absorption: Rgb): Rgb {
  const t = transmittance(meters, absorption);
  return [
    bed[0] * t[0] + deep[0] * (1 - t[0]),
    bed[1] * t[1] + deep[1] * (1 - t[1]),
    bed[2] * t[2] + deep[2] * (1 - t[2]),
  ];
}

/** How the water looks over the sky and the shore: `under` seen through, `reflected` above. */
export function surfaceColor(under: Rgb, reflected: Rgb, cosine: number, f0: number): Rgb {
  const f = fresnel(cosine, f0);
  return [
    under[0] + (reflected[0] - under[0]) * f,
    under[1] + (reflected[1] - under[1]) * f,
    under[2] + (reflected[2] - under[2]) * f,
  ];
}

/**
 * Without the scene maps, the water lets this much of what lies behind it through: more when
 * looked into straight down, none at a glance where it mirrors the sky.
 */
export function fallbackOpacity(cosine: number, f0: number): number {
  return 0.8 + 0.2 * fresnel(cosine, f0);
}

/**
 * How far along a reflected ray, from a point `(x, z)` of the water heading `(dx, dz)` (unit),
 * the shore of a round basin (center `(cx, cz)`, `radius`) is met; 0 when the point lies outside.
 */
export function shoreDistanceRound(
  x: number,
  z: number,
  dx: number,
  dz: number,
  cx: number,
  cz: number,
  radius: number,
): number {
  const ox = x - cx;
  const oz = z - cz;
  const b = ox * dx + oz * dz;
  const c = ox * ox + oz * oz - radius * radius;
  const disc = b * b - c;
  if (disc < 0) return 0;
  return Math.max(0, -b + Math.sqrt(disc));
}

/**
 * The same for a channel: banks parallel to `(ax, az)` (unit) at `halfWidth` either side of the
 * line through `(cx, cz)`. Along the channel the shore is met far away.
 */
export function shoreDistanceChannel(
  x: number,
  z: number,
  dx: number,
  dz: number,
  cx: number,
  cz: number,
  ax: number,
  az: number,
  halfWidth: number,
): number {
  const across = -(x - cx) * az + (z - cz) * ax;
  const rate = -dx * az + dz * ax;
  if (Math.abs(rate) < 1e-4) return 1e4;
  const target = rate > 0 ? halfWidth : -halfWidth;
  return Math.max(0, (target - across) / rate);
}

/**
 * The tangent of the elevation under which the shore's trees or walls stand in the reflection,
 * from a point `distance` meters from the water's edge.
 */
export function shoreElevation(distance: number, height: number, setback: number): number {
  return height / Math.max(1, distance + setback);
}

// Light.

/** The luma of a display color. */
function luma(color: Rgb): number {
  return 0.2126 * color[0] + 0.7152 * color[1] + 0.0722 * color[2];
}

/** The hemisphere sky's luma at a clear midday (`#bcd6e2`). */
const MIDDAY_HEMISPHERE_LUMA = 0.2126 * (188 / 255) + 0.7152 * (214 / 255) + 0.0722 * (226 / 255);
/** The sky's own light (hemisphere) and the sun's (three units) at a clear midday. */
const MIDDAY_HEMISPHERE = 1.1;
const MIDDAY_SUN = 2.4;

/** What `waterLight` reads of the sky's look. */
export interface WaterLightInput {
  readonly hemisphereSky: Rgb;
  readonly hemisphereIntensity: number;
  readonly lightIntensity: number;
  readonly sunElevation: number;
}

/**
 * How much light the water body scatters back, 1 at a clear midday: mostly the sky's own light
 * (a grey sky still lights the water), some of the sun's while it is up, little by the moon.
 */
export function waterLight(look: WaterLightInput): number {
  const sky =
    (look.hemisphereIntensity / MIDDAY_HEMISPHERE) *
    (luma(look.hemisphereSky) / MIDDAY_HEMISPHERE_LUMA);
  const sunUp = Math.min(1, Math.max(0, look.sunElevation / 25));
  const sun = (look.lightIntensity / MIDDAY_SUN) * (0.25 + 0.75 * sunUp);
  return Math.min(1.2, Math.max(0.03, 0.62 * sky + 0.38 * sun));
}

/** sRGB to linear light, one channel. */
export function srgbToLinear(value: number): number {
  return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
}

/** A `#rrggbb` color as linear display values (the shader composes in linear light). */
export function linearOfHex(hex: string): [number, number, number] {
  const value = Number.parseInt(hex.replace('#', ''), 16);
  return [
    srgbToLinear(((value >> 16) & 0xff) / 255),
    srgbToLinear(((value >> 8) & 0xff) / 255),
    srgbToLinear((value & 0xff) / 255),
  ];
}

/**
 * The sky the water mirrors, from the sky's color (sRGB, 0 to 1): the horizon is the color
 * behind everything (the fog meets it there), overhead a little deeper and bluer, as a real sky
 * is. Written as linear display values into `horizon` and `zenith`.
 */
export function mirroredSky(
  skyColor: Rgb,
  fogColor: Rgb,
  horizon: [number, number, number],
  zenith: [number, number, number],
): void {
  for (let channel = 0; channel < 3; channel += 1) {
    horizon[channel] = srgbToLinear(fogColor[channel] ?? 0);
  }
  const sky: [number, number, number] = [
    srgbToLinear(skyColor[0]),
    srgbToLinear(skyColor[1]),
    srgbToLinear(skyColor[2]),
  ];
  const grey = luma(sky);
  // Overhead: 25 % more saturated and 20 % darker than at the horizon.
  for (let channel = 0; channel < 3; channel += 1) {
    const value = sky[channel] ?? 0;
    zenith[channel] = Math.max(0, (grey + (value - grey) * 1.25) * 0.8);
  }
}
