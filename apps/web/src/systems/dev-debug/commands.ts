import type { ToolClass } from '@deeppull/game-data';

import { isQuality, type Quality } from '../quality.ts';
import type { SkyPin } from '../time-of-day/world-time.ts';
import { RAIN_LEVELS, strengthOfLevel, type RainLevel } from '../weather/rain-intensity.ts';
import { WEATHER_KINDS, type WeatherKind } from '../weather/weather.ts';
import { forwardOf } from '../world-layout.ts';

/**
 * The argument rules of the development debug API (`window.__deepPullDebug`): clock times,
 * weather, presets, vehicle kinds, and camera presets. Pure, so the API's parsing is tested
 * without a browser. Development only: presentation values, never game state.
 */

/**
 * The in game hour of a clock time: `'21:00'`, `'6:30'`, `'21'`, or a number of hours. Returns
 * undefined for anything else (minutes past 59, hours past 24).
 */
export function parseClock(time: string | number): number | undefined {
  if (typeof time === 'number') {
    return Number.isFinite(time) && time >= 0 && time <= 24 ? time : undefined;
  }
  const match = /^\s*(\d{1,2})(?::(\d{2}))?\s*$/.exec(time);
  if (match === null) return undefined;
  const hours = Number(match[1]);
  const minutes = match[2] === undefined ? 0 : Number(match[2]);
  if (minutes > 59) return undefined;
  const hour = hours + minutes / 60;
  return hour <= 24 ? hour : undefined;
}

/** The rain level nearest a strength from 0 to 1 (`strengthOfLevel`). */
export function rainLevelOfStrength(strength: number): RainLevel {
  let best: RainLevel = 'rain';
  let bestGap = Infinity;
  for (const level of RAIN_LEVELS) {
    const gap = Math.abs(strengthOfLevel(level) - strength);
    if (gap < bestGap) {
      best = level;
      bestGap = gap;
    }
  }
  return best;
}

/** What `setWeather` pins: the weather, and for rain how hard it falls. */
export type WeatherPin = Pick<SkyPin, 'weather' | 'rain'>;

/**
 * The pin of `setWeather(kind, intensity)`. `kind` is a weather (`clear`, `overcast`, `rain`) or
 * a rain level (`drizzle`, `heavy`); `intensity` is a rain level or a strength from 0 to 1. A
 * kind of `'auto'` (or nothing) gives the weather back to the chain clock.
 *
 * @throws RangeError for an unknown kind or intensity.
 */
export function weatherPin(kind?: string, intensity?: string | number): WeatherPin {
  if (kind === undefined || kind === 'auto') return {};
  const level = RAIN_LEVELS.find((candidate) => candidate === kind);
  const weather: WeatherKind | undefined =
    level === undefined ? WEATHER_KINDS.find((candidate) => candidate === kind) : 'rain';
  if (weather === undefined) {
    throw new RangeError(
      `No weather "${kind}". Use ${[...WEATHER_KINDS, 'drizzle', 'heavy', 'auto'].join(', ')}.`,
    );
  }
  if (weather !== 'rain') return { weather };
  if (intensity === undefined) return { weather, rain: level ?? 'rain' };
  if (typeof intensity === 'number') {
    if (!Number.isFinite(intensity)) throw new RangeError('A rain strength is from 0 to 1.');
    return { weather, rain: rainLevelOfStrength(Math.min(1, Math.max(0, intensity))) };
  }
  const named = RAIN_LEVELS.find((candidate) => candidate === intensity);
  if (named === undefined) {
    throw new RangeError(`No rain level "${intensity}". Use ${RAIN_LEVELS.join(', ')}, or 0 to 1.`);
  }
  return { weather, rain: named };
}

/** A change of the pin: a key set to `undefined` lets that part follow the clock again. */
export interface PinChange {
  readonly hour?: number | undefined;
  readonly weather?: WeatherKind | undefined;
  readonly rain?: RainLevel | undefined;
}

/**
 * Merges a change into the current pin: an `undefined` field of `change` that is present as a
 * key lets that part follow the clock again; an absent key keeps it.
 */
export function mergePin(current: SkyPin, change: PinChange): SkyPin {
  const hour = 'hour' in change ? change.hour : current.hour;
  const weather = 'weather' in change ? change.weather : current.weather;
  const rain = weather !== 'rain' ? undefined : 'rain' in change ? change.rain : current.rain;
  return {
    ...(hour === undefined ? {} : { hour }),
    ...(weather === undefined ? {} : { weather }),
    ...(rain === undefined ? {} : { rain }),
  };
}

/** The render preset of `setPreset`, or undefined. */
export function presetOf(value: unknown): Quality | undefined {
  return isQuality(value) ? value : undefined;
}

/** The vehicle kinds of `spawnVehicle`: the class each stands for, `own` for the chain's. */
export const VEHICLE_KINDS: Readonly<Record<string, ToolClass | 'own'>> = {
  own: 'own',
  car: 1,
  starter: 1,
  pickup: 2,
  truck: 3,
  heavy: 3,
  crane: 4,
};

/**
 * The vehicle class of a kind (`car`, `pickup`, `truck`, `crane`, a class number 1 to 4) or
 * `'own'` for the vehicle the chain says the player drives.
 *
 * @throws RangeError for anything else.
 */
export function vehicleKindOf(kind: string | number | undefined): ToolClass | 'own' {
  if (kind === undefined) return 'own';
  if (typeof kind === 'number') {
    if (kind === 1 || kind === 2 || kind === 3 || kind === 4) return kind;
    throw new RangeError('A vehicle class is 1 to 4.');
  }
  const found = VEHICLE_KINDS[kind.trim().toLowerCase()];
  if (found === undefined) {
    throw new RangeError(`No vehicle "${kind}". Use ${Object.keys(VEHICLE_KINDS).join(', ')}.`);
  }
  return found;
}

/** A point in the world. */
export interface Point3 {
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

/** What a camera preset follows: the player on foot or the vehicle, and the way it faces. */
export interface CameraSubject extends Point3 {
  readonly heading: number;
}

/** Where the development camera stands and the point it looks at. */
export interface CameraPlacement {
  readonly position: Point3;
  readonly look: Point3;
}

export const CAMERA_PRESETS = [
  'game',
  'behind',
  'front',
  'side',
  'low',
  'aerial',
  'overhead',
] as const;

export type CameraPreset = (typeof CAMERA_PRESETS)[number];

export function isCameraPreset(value: unknown): value is CameraPreset {
  return CAMERA_PRESETS.some((preset) => preset === value);
}

/**
 * Each preset relative to the subject: meters ahead (negative is behind), to the right, and up
 * for the camera, and the height above the subject's feet it looks at.
 */
const PRESET_OFFSETS: Readonly<
  Record<Exclude<CameraPreset, 'game'>, { ahead: number; right: number; up: number; look: number }>
> = {
  behind: { ahead: -6, right: 0, up: 2.4, look: 1.2 },
  front: { ahead: 5.5, right: 0, up: 1.6, look: 1.1 },
  side: { ahead: 0, right: 5.5, up: 1.4, look: 1 },
  low: { ahead: 3, right: 0.6, up: 0.35, look: 1.2 },
  aerial: { ahead: -22, right: 0, up: 16, look: 1 },
  // A hair ahead, so the look direction is never straight down the up axis.
  overhead: { ahead: 0.05, right: 0, up: 35, look: 0 },
};

/** Where a preset puts the camera for a subject. `game` gives the view back to the game. */
export function cameraPlacement(
  preset: CameraPreset,
  subject: CameraSubject,
): CameraPlacement | undefined {
  if (preset === 'game') return undefined;
  const offset = PRESET_OFFSETS[preset];
  const forward = forwardOf(subject.heading);
  // Facing +Z (heading 0), the right hand is -X.
  const right = { x: -forward.z, z: forward.x };
  return {
    position: {
      x: subject.x + forward.x * offset.ahead + right.x * offset.right,
      y: subject.y + offset.up,
      z: subject.z + forward.z * offset.ahead + right.z * offset.right,
    },
    look: { x: subject.x, y: subject.y + offset.look, z: subject.z },
  };
}
