import type { WeatherMix } from '../weather/weather.ts';
import {
  NIGHT_ELEVATION_DEGREES,
  dayPhase,
  morningFog,
  smoothstep,
  sunDirectionInto,
  sunElevation,
  type DayPhase,
} from './clock.ts';

/**
 * What the sky of the world looks like at an hour and in a weather (PRD 5.3, ADR 0003): the one
 * directional light (the sun by day, the moon by night), the color of the sky and the fog, the
 * hemisphere and the emitters of the environment, the glow of the street lamps, and the
 * fireflies. Pure and allocation free: `skyLookAt` writes into a look made once with
 * `createSkyLook`, so the sky can follow the clock every frame. Colors are sRGB, 0 to 1.
 */

export type Rgb = [number, number, number];

export interface SkyLook {
  hour: number;
  phase: DayPhase;
  /** Elevation of the sun, in degrees. */
  sunElevation: number;
  /** True below `NIGHT_ELEVATION_DEGREES`. */
  night: boolean;
  /** Unit vector from the ground toward the light: the sun, or the moon at night. */
  readonly lightDirection: [number, number, number];
  readonly lightColor: Rgb;
  /** three's light intensity (`lightIntensity` converts it). 0 while the light swaps sides. */
  lightIntensity: number;
  /** The color behind everything, and the color of the fog. */
  readonly skyColor: Rgb;
  readonly fogColor: Rgb;
  /** Multipliers on the quality preset's fog distances: fog only ever closes in. */
  fogNearScale: number;
  fogFarScale: number;
  readonly hemisphereSky: Rgb;
  readonly hemisphereGround: Rgb;
  hemisphereIntensity: number;
  /** Scale of the environment's emitters (drei's `environmentIntensity`). */
  environmentIntensity: number;
  /** Brightness of the sun or moon disc among the emitters. */
  discIntensity: number;
  readonly discColor: Rgb;
  /** 0 by day to 1 when the street lamps glow fully. */
  lampGlow: number;
  /** 0 to 1: how many fireflies are out. */
  fireflies: number;
  /** The weather mix the look was made with. */
  overcast: number;
  rain: number;
  /**
   * How hard the rain falls, 0 to 1, at most `rain` (`weather/rain-intensity.ts`): a drizzle
   * darkens the sky less than a downpour.
   */
  rainStrength: number;
}

export function createSkyLook(): SkyLook {
  return {
    hour: 12,
    phase: 'day',
    sunElevation: 60,
    night: false,
    lightDirection: [0, 1, 0],
    lightColor: [1, 1, 1],
    lightIntensity: 0,
    skyColor: [0, 0, 0],
    fogColor: [0, 0, 0],
    fogNearScale: 1,
    fogFarScale: 1,
    hemisphereSky: [0, 0, 0],
    hemisphereGround: [0, 0, 0],
    hemisphereIntensity: 0,
    environmentIntensity: 0,
    discIntensity: 0,
    discColor: [1, 1, 1],
    lampGlow: 0,
    fireflies: 0,
    overcast: 0,
    rain: 0,
    rainStrength: 0,
  };
}

/** A key of a gradient over the sun's elevation: degrees and an sRGB color. */
type ColorKey = readonly [degrees: number, color: Rgb];

function hex(value: number): Rgb {
  return [((value >> 16) & 0xff) / 255, ((value >> 8) & 0xff) / 255, (value & 0xff) / 255];
}

/** The sky over the elevation: night blue, the purple and orange of twilight, the day's haze. */
const SKY_KEYS: readonly ColorKey[] = [
  [-18, hex(0x0a111e)],
  [-8, hex(0x141d33)],
  [-3, hex(0x4a4462)],
  [1, hex(0xd99a78)],
  [6, hex(0xe8bf9c)],
  [16, hex(0xc6d7dd)],
  [35, hex(0xbcd6e2)],
];

/** The sunlight: deep orange at the horizon, white high up. */
const SUN_KEYS: readonly ColorKey[] = [
  [-2, hex(0xff7a3c)],
  [3, hex(0xff9a58)],
  [10, hex(0xffc58f)],
  [22, hex(0xffe6c2)],
  [35, hex(0xfff0d4)],
];

/** The sky half of the hemisphere light. */
const HEMI_SKY_KEYS: readonly ColorKey[] = [
  [-12, hex(0x2c3b5e)],
  [-3, hex(0x51577a)],
  [3, hex(0xc9a994)],
  [15, hex(0xbcd6e2)],
];

/** The ground half of the hemisphere light: the grass, darkened at night. */
const HEMI_GROUND_KEYS: readonly ColorKey[] = [
  [-10, hex(0x1d2219)],
  [0, hex(0x4f5640)],
  [12, hex(0x6f7a55)],
];

const MOON_COLOR = hex(0xa8bcff);
/** Grey of an overcast sky by day, of a rain sky, and of either at night. */
const OVERCAST_DAY = hex(0xa4adb2);
const RAIN_DAY = hex(0x838d93);
const OVERCAST_NIGHT = hex(0x151a22);
/** The milky white of morning fog. */
const FOG_WHITE = hex(0xdfe3e2);

/** The sun's light at full height, in three's units (the placeholder sky's 2.4). */
const SUN_INTENSITY = 2.4;
/** The hemisphere light by day (three's units). */
const HEMISPHERE_DAY = 1.1;

/**
 * The light of the night, in one place (PRD 5.3): how bright the moon is, how much of it the
 * clouds and the rain let through, and the least sky light the world ever gets, so the road
 * edge, the fences, and the lake shore read at 30 to 50 m without a lamp or the headlamps, in
 * any weather from dusk to dawn. The night stays a night: the moonlight and the sky light lean
 * to a cool blue, and a street lamp is still many times brighter and warmer than either.
 */
export const NIGHT_LIGHT = {
  /** The moon's light on a clear night (three's units). */
  moon: 1.0,
  /** Share of the moonlight a full overcast swallows (the sun loses `SUN_CLOUD_LOSS`). */
  moonCloudLoss: 0.5,
  /** Share of what is left that a downpour swallows (the sun loses `SUN_RAIN_LOSS`). */
  moonRainLoss: 0.35,
  /** The hemisphere light at night (three's units). */
  hemisphere: 0.9,
  /** The moonlit blue the sky half of the hemisphere leans to at night, by `skyTintShare`. */
  skyTint: hex(0x3c4f80),
  skyTintShare: 0.45,
  /**
   * The least sky light at full night, as `ambientLevel` measures it (the linear luma of the
   * sky half times the hemisphere intensity over pi): about a third of the clear moonlight, so
   * the shade of a wall or a tree is never black.
   */
  ambientFloor: 0.036,
  /**
   * The least light at full night on a surface facing up, sky light and moonlight together
   * (`ambientLevel` plus `moonLevel`): the sky light makes up what the moon does not give, at
   * the twilight swap of the sun for the moon, under clouds, and in rain.
   */
  floor: 0.085,
  /**
   * The sky half is lifted to the floor toward this pale moonlit blue (the color of a moonlit
   * cloud cover) before its intensity is raised: a lighter color brightens the sky light
   * without making it a grey day, and the water, which reads the sky's display color
   * (`water-look.ts`), follows it in proportion.
   */
  floorSky: hex(0x7d93c4),
} as const;

/** Shares of the sunlight the clouds and the rain swallow. */
const SUN_CLOUD_LOSS = 0.72;
const SUN_RAIN_LOSS = 0.65;

/** sRGB to linear light, one channel. */
function linearOf(value: number): number {
  return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
}

/**
 * The sky light a surface facing up gets from the hemisphere of a look, as the environment
 * bakes it (`environment-radiance.ts`: the sky half's linear color times the intensity over pi),
 * as a linear luma.
 */
export function ambientLevel(look: Pick<SkyLook, 'hemisphereSky' | 'hemisphereIntensity'>): number {
  return (linearLuma(look.hemisphereSky) * look.hemisphereIntensity) / Math.PI;
}

/**
 * The direct light a surface facing up gets from the sun or the moon of a look, as a linear
 * luma: the light's linear strength (three's intensity over pi, `lightIntensity` of
 * `scene-look.ts`) times its color, at the height it shines from.
 */
export function moonLevel(
  look: Pick<SkyLook, 'lightColor' | 'lightIntensity' | 'lightDirection'>,
): number {
  const height = Math.max(0, look.lightDirection[1]);
  return (look.lightIntensity / Math.PI) * linearLuma(look.lightColor) * height;
}

// Scratch of `liftSkyLight`.
const LIFT_FROM: Rgb = [0, 0, 0];

/**
 * Raises the sky light of `out` to `floor` (`ambientLevel`) when it is under it: the sky half
 * moves toward `NIGHT_LIGHT.floorSky` just as far as needed, and only past that color does the
 * intensity grow. Continuous in every input, so the light never jumps.
 */
function liftSkyLight(out: SkyLook, floor: number): void {
  if (floor <= 0 || ambientLevel(out) >= floor) return;
  copyRgb(out.hemisphereSky, LIFT_FROM);
  copyRgb(NIGHT_LIGHT.floorSky, out.hemisphereSky);
  const full = ambientLevel(out);
  if (full <= floor) {
    if (full > 0) out.hemisphereIntensity *= floor / full;
    return;
  }
  // The share of the way to the floor's color that meets the floor: the level grows with it.
  let low = 0;
  let high = 1;
  for (let step = 0; step < 18; step += 1) {
    const middle = (low + high) / 2;
    copyRgb(LIFT_FROM, out.hemisphereSky);
    mixInto(out.hemisphereSky, NIGHT_LIGHT.floorSky, middle);
    if (ambientLevel(out) < floor) low = middle;
    else high = middle;
  }
  copyRgb(LIFT_FROM, out.hemisphereSky);
  mixInto(out.hemisphereSky, NIGHT_LIGHT.floorSky, high);
}

function linearLuma(color: Readonly<Rgb>): number {
  return 0.2126 * linearOf(color[0]) + 0.7152 * linearOf(color[1]) + 0.0722 * linearOf(color[2]);
}

function gradientInto(keys: readonly ColorKey[], degrees: number, out: Rgb): void {
  const first = keys[0];
  const last = keys[keys.length - 1];
  if (first === undefined || last === undefined) return;
  if (degrees <= first[0]) {
    copyRgb(first[1], out);
    return;
  }
  for (let index = 1; index < keys.length; index += 1) {
    const high = keys[index];
    const low = keys[index - 1];
    if (high === undefined || low === undefined) continue;
    if (degrees <= high[0]) {
      const t = (degrees - low[0]) / (high[0] - low[0]);
      out[0] = low[1][0] + (high[1][0] - low[1][0]) * t;
      out[1] = low[1][1] + (high[1][1] - low[1][1]) * t;
      out[2] = low[1][2] + (high[1][2] - low[1][2]) * t;
      return;
    }
  }
  copyRgb(last[1], out);
}

function copyRgb(from: Readonly<Rgb>, out: Rgb): void {
  out[0] = from[0];
  out[1] = from[1];
  out[2] = from[2];
}

/** Moves `out` toward `to` by `t`. */
function mixInto(out: Rgb, to: Readonly<Rgb>, t: number): void {
  out[0] += (to[0] - out[0]) * t;
  out[1] += (to[1] - out[1]) * t;
  out[2] += (to[2] - out[2]) * t;
}

function scaleRgb(out: Rgb, by: number): void {
  out[0] *= by;
  out[1] *= by;
  out[2] *= by;
}

// Scratch of the mixes.
const GREY: Rgb = [0, 0, 0];
const RAIN_GREY: Rgb = [0, 0, 0];

/** The luma of an sRGB color, for greying it. */
function lumaOf(color: Readonly<Rgb>): number {
  return 0.2126 * color[0] + 0.7152 * color[1] + 0.0722 * color[2];
}

/** Moves `out` toward its own grey by `t`. */
function desaturate(out: Rgb, t: number): void {
  const luma = lumaOf(out);
  out[0] += (luma - out[0]) * t;
  out[1] += (luma - out[1]) * t;
  out[2] += (luma - out[2]) * t;
}

/**
 * Writes the look of the sky at `hour` (0 to 24) in the weather `mix` into `out`. `strength`
 * is how hard the rain falls (`rainStrengthAt`), 0 to 1; left out, the rain share stands for it.
 */
export function skyLookAt(
  hour: number,
  mix: Readonly<WeatherMix>,
  out: SkyLook,
  strength: number = mix.rain,
): SkyLook {
  const elevation = sunElevation(hour);
  const overcast = Math.min(1, Math.max(0, mix.overcast));
  const rain = Math.min(overcast, Math.max(0, mix.rain));
  const falling = Math.min(rain, Math.max(0, strength));
  /**
   * How much the rain mutes the world: most of it comes with any rain (the clouds are down),
   * the rest with a harder rain. A drizzle is about 0.6, a downpour 1.
   */
  const shade = 0.45 * rain + 0.55 * falling;
  const fog = morningFog(hour);
  /** 0 at night to 1 in full daylight. */
  const daylight = smoothstep(NIGHT_ELEVATION_DEGREES, 10, elevation);

  out.hour = hour;
  out.phase = dayPhase(hour);
  out.sunElevation = elevation;
  out.night = elevation < NIGHT_ELEVATION_DEGREES;
  out.overcast = overcast;
  out.rain = rain;
  out.rainStrength = falling;

  // The light: the sun while it is up, the moon once it is well down; both fade to nothing at
  // -3 degrees, where the light swaps sides unseen.
  sunDirectionInto(hour, out.lightDirection);
  const sunUp = elevation > -3;
  if (sunUp) {
    gradientInto(SUN_KEYS, elevation, out.lightColor);
    out.lightIntensity = SUN_INTENSITY * smoothstep(-3, 24, elevation);
  } else {
    out.lightDirection[0] = -out.lightDirection[0];
    out.lightDirection[1] = -out.lightDirection[1];
    out.lightDirection[2] = -out.lightDirection[2];
    copyRgb(MOON_COLOR, out.lightColor);
    out.lightIntensity = NIGHT_LIGHT.moon * smoothstep(-3, -12, elevation);
  }
  // Clouds swallow most of the sunlight and rain nearly all of it. The moonlight reaches the
  // ground through thin night clouds better, so a cloudy night keeps its shapes.
  const night = 1 - daylight;
  const cloudLoss = SUN_CLOUD_LOSS + (NIGHT_LIGHT.moonCloudLoss - SUN_CLOUD_LOSS) * night;
  const rainLoss = SUN_RAIN_LOSS + (NIGHT_LIGHT.moonRainLoss - SUN_RAIN_LOSS) * night;
  out.lightIntensity *= (1 - cloudLoss * overcast) * (1 - rainLoss * shade);
  // A grey sky turns the warm light white, and rain drains the color out of it.
  mixInto(out.lightColor, OVERCAST_DAY, 0.5 * overcast * daylight);
  desaturate(out.lightColor, 0.6 * shade);

  // The sky, greyed by clouds (dark grey at night), whitened by the morning fog.
  gradientInto(SKY_KEYS, elevation, out.skyColor);
  copyRgb(OVERCAST_NIGHT, GREY);
  mixInto(GREY, OVERCAST_DAY, daylight);
  copyRgb(OVERCAST_NIGHT, RAIN_GREY);
  mixInto(RAIN_GREY, RAIN_DAY, daylight);
  mixInto(GREY, RAIN_GREY, shade);
  mixInto(out.skyColor, GREY, 0.85 * overcast);
  desaturate(out.skyColor, 0.35 * shade);
  mixInto(out.skyColor, FOG_WHITE, 0.55 * fog * daylight * (1 - overcast * 0.5));
  copyRgb(out.skyColor, out.fogColor);

  // The fog closes in with the morning fog, the clouds, the rain, and the dark.
  // Rain thickens the air into a mist: the far edge closes in further the harder it falls.
  out.fogNearScale = (1 - 0.85 * fog) * (1 - 0.55 * shade) * (1 - 0.3 * night);
  out.fogFarScale =
    (1 - 0.6 * fog) * (1 - 0.18 * overcast) * (1 - 0.42 * shade) * (1 - 0.2 * night);

  // The hemisphere: the sky's own colors above, the grass below; flatter under clouds.
  gradientInto(HEMI_SKY_KEYS, elevation, out.hemisphereSky);
  mixInto(out.hemisphereSky, GREY, 0.7 * overcast);
  desaturate(out.hemisphereSky, 0.4 * shade);
  gradientInto(HEMI_GROUND_KEYS, elevation, out.hemisphereGround);
  if (shade > 0) {
    // Wet ground throws back less light, and a greyer one.
    scaleRgb(out.hemisphereGround, 1 - 0.3 * shade);
    desaturate(out.hemisphereGround, 0.4 * shade);
  }
  out.hemisphereIntensity =
    (NIGHT_LIGHT.hemisphere + (HEMISPHERE_DAY - NIGHT_LIGHT.hemisphere) * daylight) *
    (1 + 0.12 * overcast * daylight) *
    (1 - 0.2 * shade);
  // At night the sky light leans to the moonlit blue, and never falls under the night's floor:
  // clouds and rain darken it down to the floor, not to black.
  mixInto(out.hemisphereSky, NIGHT_LIGHT.skyTint, NIGHT_LIGHT.skyTintShare * night);
  const floor = Math.max(
    NIGHT_LIGHT.ambientFloor * night,
    NIGHT_LIGHT.floor * night - moonLevel(out),
  );
  liftSkyLight(out, floor);

  // The environment's emitters: a bright disc where the light comes from, less behind clouds.
  out.environmentIntensity = 0.25 + 0.25 * daylight;
  copyRgb(out.lightColor, out.discColor);
  out.discIntensity = sunUp
    ? 4 * smoothstep(-3, 10, elevation) * (1 - 0.8 * overcast)
    : 1.2 * smoothstep(-3, -12, elevation) * (1 - 0.8 * overcast);

  out.lampGlow = 1 - smoothstep(-3, 5, elevation);
  out.fireflies = (1 - smoothstep(-8, -3, elevation)) * (1 - rain);
  return out;
}

/**
 * A number that changes only when the environment a look gives changes visibly: its colors to
 * 1/32, its intensities to 0.04, and the light's direction to about 11 degrees. The sky bakes a
 * new environment only when this changes (ADR 0003: a small environment, rebuilt rarely).
 */
export function environmentKey(look: Readonly<SkyLook>): number {
  keyState = 17;
  addColorKey(look.skyColor);
  addColorKey(look.hemisphereSky);
  addColorKey(look.hemisphereGround);
  addColorKey(look.discColor);
  addKey(Math.round(look.hemisphereIntensity / 0.04));
  addKey(Math.round(look.environmentIntensity / 0.04));
  addKey(Math.round(look.discIntensity / 0.25));
  addKey(Math.round(look.lightDirection[0] * 5));
  addKey(Math.round(look.lightDirection[1] * 5));
  addKey(Math.round(look.lightDirection[2] * 5));
  return keyState;
}

// The running hash of `environmentKey`: module state, so the key allocates nothing per frame.
let keyState = 17;

function addKey(value: number): void {
  keyState = (Math.imul(keyState, 31) + value) | 0;
}

function addColorKey(color: Readonly<Rgb>): void {
  addKey(Math.round(color[0] * 32));
  addKey(Math.round(color[1] * 32));
  addKey(Math.round(color[2] * 32));
}

/** `#rrggbb` of an sRGB color, for the environment spec and the clear color. */
export function hexOf(color: Readonly<Rgb>): string {
  const channel = (value: number): string =>
    Math.round(Math.min(1, Math.max(0, value)) * 255)
      .toString(16)
      .padStart(2, '0');
  return `#${channel(color[0])}${channel(color[1])}${channel(color[2])}`;
}

/** Real seconds between two bakes of the environment at least. */
export const MIN_BAKE_SECONDS = 6;

/**
 * Decides when the sky bakes a new environment: when the key of the look changed since the
 * last bake, and no sooner than `MIN_BAKE_SECONDS` after it. A change that comes too soon waits
 * and is baked at the next allowed moment.
 */
export class BakeThrottle {
  private baked: number | undefined = undefined;
  private last = -Infinity;

  /** True when a bake of the look with `key` should start at `now`, in seconds. */
  want(key: number, now: number): boolean {
    if (key === this.baked) return false;
    if (now - this.last < MIN_BAKE_SECONDS) return false;
    this.baked = key;
    this.last = now;
    return true;
  }

  /** Forgets the last bake: the next `want` is true. */
  reset(): void {
    this.baked = undefined;
    this.last = -Infinity;
  }
}
