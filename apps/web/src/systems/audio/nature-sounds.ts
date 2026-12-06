import type { LakeId } from '@deeppull/game-data';

import type { SoundSlotId } from '../../assets/manifest.ts';
import {
  channelCorridors,
  channelDistance,
  lakeSite,
  TOWN_RADIUS_METERS,
} from '../world-layout.ts';
import type { AudioEngine } from './engine.ts';
import { LoopVoice } from './loop-voice.ts';

/**
 * Nature and Town life around the listener (audio v2, section B): beds that rise and fall with
 * where the listener is, the hour, and the weather (crickets at night and insects by day away
 * from Town, frogs and lapping water near a lake's shore, the river near flowing water, leaves in
 * the wind around the trees, rain on the water, the leaves, or the roof; the murmur, the market,
 * the flags of Town by day and its lamps buzzing at night), and calls now and then (an owl at
 * night, a rooster in the morning near the village, a dog far off, Town's wind chime). The beds
 * are quiet layers under the area's ambience, on the outdoor ambience bus (muffled indoors).
 * Purely public state: the place, the clock, the sky. Pure but for the `NatureAudio` runtime.
 */

/** The beds, in a fixed order (an index per bed, no allocation per frame). */
export const NATURE_BEDS = [
  'crickets-night',
  'insects-day',
  'frogs-pond',
  'water-lap-shore',
  'river-flow',
  'leaves-wind',
  'rain-on-water',
  'rain-on-leaves',
  'rain-on-roof',
  'crowd-murmur',
  'market-clatter',
  'flag-flap',
  'lamp-buzz',
] as const satisfies readonly SoundSlotId[];

export type NatureBed = (typeof NATURE_BEDS)[number];

/** The calls now and then. */
export const NATURE_CALLS = [
  'owl-night',
  'rooster-morning',
  'distant-dog',
  'wind-chime',
] as const satisfies readonly SoundSlotId[];

export interface NatureInput {
  /** Where the listener stands. */
  readonly x: number;
  readonly z: number;
  /** The hour of the day, 0 to 24. */
  readonly hour: number;
  /** How dark it is, 0 (day) to 1 (night): the lamps' glow. */
  readonly dark: number;
  /** How hard it rains, 0 to 1. */
  readonly rain: number;
  /** True inside a building. */
  readonly indoors: boolean;
}

/** Meters from a lake's shore over which its frogs and lapping water fade out. */
export const SHORE_METERS = 45;
/** Meters from flowing water over which the river fades out. */
export const RIVER_METERS = 60;
/** Town's streets: the life of Town fades out past its edge. */
export const TOWN_FADE_METERS = 40;
/** The Forest Lake, whose trees rustle in the wind. */
const FOREST_LAKE: LakeId = 2;
/** The Village Pond, whose rooster crows in the morning. */
const VILLAGE_POND: LakeId = 1;
const LAKES: readonly LakeId[] = [1, 2, 3, 4];

/** Meters from a point to the shore of a lake's square water (0 at the shore, inside or out). */
export function shoreDistance(lakeId: LakeId, x: number, z: number): number {
  const site = lakeSite(lakeId);
  const dx = x - site.center.x;
  const dz = z - site.center.z;
  const sin = Math.sin(site.heading);
  const cos = Math.cos(site.heading);
  const along = dx * sin + dz * cos;
  const across = dx * cos - dz * sin;
  return Math.abs(Math.max(Math.abs(along), Math.abs(across)) - site.size / 2);
}

/** Writes the level of one bed. */
function put(out: Float32Array, bed: NatureBed, level: number): void {
  out[NATURE_BEDS.indexOf(bed)] = Math.min(1, Math.max(0, level));
}

/** 1 at `distance` 0, fading smoothly to 0 at `range`. */
function near(distance: number, range: number): number {
  const share = Math.min(1, Math.max(0, 1 - distance / range));
  return share * share * (3 - 2 * share);
}

/**
 * The level of every bed now, 0 to 1, written into `out` in the order of `NATURE_BEDS`.
 * Quiet by design: the area's ambience carries the place, these add what is near.
 */
export function natureLevels(input: NatureInput, out: Float32Array): Float32Array {
  out.fill(0);
  const night = Math.min(1, Math.max(0, input.dark));
  const day = 1 - night;
  const rain = Math.min(1, Math.max(0, input.rain));
  const dry = 1 - Math.min(1, rain * 2);
  const town = near(
    Math.max(0, Math.hypot(input.x, input.z) - TOWN_RADIUS_METERS),
    TOWN_FADE_METERS,
  );
  const country = 1 - town;
  let shore = 0;
  let forest = 0;
  for (const lake of LAKES) {
    const share = near(shoreDistance(lake, input.x, input.z), SHORE_METERS);
    shore = Math.max(shore, share);
    if (lake === FOREST_LAKE) forest = near(shoreDistance(lake, input.x, input.z), 90);
  }
  let river = 0;
  for (const corridor of channelCorridors()) {
    river = Math.max(river, near(channelDistance(corridor, input.x, input.z), RIVER_METERS));
  }
  if (input.indoors) {
    put(out, 'rain-on-roof', 0.55 * rain);
    return out;
  }
  put(out, 'crickets-night', 0.4 * night * country * dry);
  put(out, 'insects-day', 0.22 * day * country * dry);
  // Frogs call at dusk and at night, more after rain.
  put(out, 'frogs-pond', shore * (0.12 + 0.3 * night) * (1 + 0.5 * rain) * country);
  put(out, 'water-lap-shore', 0.35 * shore);
  put(out, 'river-flow', 0.45 * river);
  put(out, 'leaves-wind', 0.3 * forest + 0.08 * country);
  put(out, 'rain-on-water', 0.5 * rain * Math.max(shore, river));
  put(out, 'rain-on-leaves', 0.4 * rain * Math.max(forest, 0.3 * country));
  put(out, 'crowd-murmur', 0.3 * town * day * dry);
  put(
    out,
    'market-clatter',
    0.2 * town * day * dry * (input.hour >= 7 && input.hour < 17 ? 1 : 0.3),
  );
  put(out, 'flag-flap', 0.12 * town);
  put(out, 'lamp-buzz', 0.1 * town * night);
  return out;
}

/** Seconds between two calls of each kind, at least and at most. */
const CALL_GAPS: Readonly<Record<(typeof NATURE_CALLS)[number], readonly [number, number]>> = {
  'owl-night': [25, 70],
  'rooster-morning': [35, 90],
  'distant-dog': [35, 100],
  'wind-chime': [18, 45],
};

/** Whether a call fits now: its hour, its place, the weather. */
export function callFits(call: (typeof NATURE_CALLS)[number], input: NatureInput): boolean {
  if (input.indoors || input.rain > 0.6) return false;
  const inTown = Math.hypot(input.x, input.z) <= TOWN_RADIUS_METERS + TOWN_FADE_METERS;
  switch (call) {
    case 'owl-night':
      return input.dark > 0.7 && !inTown;
    case 'rooster-morning':
      return (
        input.hour >= 5.5 && input.hour < 8.5 && shoreDistance(VILLAGE_POND, input.x, input.z) < 160
      );
    case 'distant-dog':
      return !inTown;
    case 'wind-chime':
      return inTown && input.rain < 0.3;
  }
}

/** The runtime: one steered loop per bed, and the calls on their own clocks. */
export class NatureAudio {
  private readonly voices: LoopVoice[];
  private readonly levels = new Float32Array(NATURE_BEDS.length);
  private readonly next = new Float64Array(NATURE_CALLS.length).fill(Number.NaN);
  private readonly engine: AudioEngine;
  private readonly random: () => number;

  constructor(
    engine: AudioEngine,
    context: BaseAudioContext,
    output: AudioNode,
    random: () => number = Math.random,
  ) {
    this.engine = engine;
    this.random = random;
    this.voices = NATURE_BEDS.map((bed) => new LoopVoice(engine, context, bed, { output, random }));
  }

  /** One frame: `dt` seconds since the last, `now` seconds on a steady clock. */
  step(input: NatureInput, dt: number, now: number): void {
    natureLevels(input, this.levels);
    for (let index = 0; index < this.voices.length; index += 1) {
      this.voices[index]?.set(this.levels[index] ?? 0, 1, dt);
    }
    for (let index = 0; index < NATURE_CALLS.length; index += 1) {
      const call = NATURE_CALLS[index];
      if (call === undefined) continue;
      if (!callFits(call, input)) {
        this.next[index] = Number.NaN;
        continue;
      }
      const [low, high] = CALL_GAPS[call];
      const due = this.next[index] ?? Number.NaN;
      if (Number.isNaN(due)) {
        this.next[index] = now + (low + (high - low) * this.random()) * 0.5;
      } else if (now >= due) {
        this.next[index] = now + low + (high - low) * this.random();
        this.engine.play(call, { gain: 0.5 + 0.3 * this.random() });
      }
    }
  }

  dispose(): void {
    for (const voice of this.voices) voice.dispose();
  }
}
