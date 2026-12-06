import type { ToolClass } from '@deeppull/game-data';

import type { SoundSlotId } from '../../assets/manifest.ts';
import type { GroundKind } from '../terrain/ground-kind.ts';
import { dbToGain } from './audio-mix.ts';

/**
 * How the player's vehicle sounds, as pure functions of what the physics does (audio v2,
 * section A 1 to 3): the engine's revs and load crossfade four recorded layers (idle, low, mid,
 * high) and an off-load layer, each pitched by how far the revs are from where it was
 * recorded; the tires roll per surface under each wheel; the skid follows the tires' real grip
 * use and the brake pressure; the wind and the gearbox whine follow the speed. Nothing here
 * reads the chain or a decrypted value.
 */

/** The engine sets of the four vehicle classes. */
export type EngineKind = 'car' | 'pickup' | 'heavy-truck' | 'crane';
export type EngineLayer = 'idle' | 'low' | 'mid' | 'high' | 'offload';
export const ENGINE_LAYERS = [
  'idle',
  'low',
  'mid',
  'high',
  'offload',
] as const satisfies readonly EngineLayer[];
/** The on-load layers, low revs first. */
export const LOAD_LAYERS = ['idle', 'low', 'mid', 'high'] as const;

const ENGINE_KINDS = {
  1: 'car',
  2: 'pickup',
  3: 'heavy-truck',
  4: 'crane',
} as const satisfies Record<ToolClass, EngineKind>;

export function engineKindOf(vehicleClass: ToolClass): EngineKind {
  return ENGINE_KINDS[vehicleClass];
}

/** The slot of one layer of an engine set. */
export function engineLayerSlot(kind: EngineKind, layer: EngineLayer): SoundSlotId {
  return `engine-${kind}-${layer}`;
}

/**
 * Idle revs as a share of the engine's top revs: a petrol car idles near 800 of 6,000, a diesel
 * truck near 600 of 2,500.
 */
export const IDLE_SHARE: Readonly<Record<EngineKind, number>> = {
  car: 0.13,
  pickup: 0.16,
  'heavy-truck': 0.24,
  crane: 0.24,
};

/** Where each on-load layer was recorded, as a share of the band from idle to the top. */
const LAYER_POINT: Readonly<Record<Exclude<EngineLayer, 'offload'>, number>> = {
  idle: 0,
  low: 0.3,
  mid: 0.6,
  high: 0.9,
};
/** Where the off-load layer was recorded. */
const OFFLOAD_POINT = 0.5;
/** The pitch of a layer stays within these, so no layer is stretched past recognition. */
export const LAYER_RATE_RANGE: readonly [number, number] = [0.7, 1.45];

/** The revs of a layer's recording, as a share of the top revs. */
export function layerRevs(kind: EngineKind, layer: EngineLayer): number {
  const idle = IDLE_SHARE[kind];
  const point = layer === 'offload' ? OFFLOAD_POINT : LAYER_POINT[layer];
  return idle + (1 - idle) * point;
}

export interface EngineInput {
  /** The drivetrain's revs: the speed as a share of the gear's end, 0 to 1 (`telemetry.revs`). */
  readonly revs: number;
  /** The pedal, 0 to 1. */
  readonly throttle: number;
  /** Speed over the ground, m/s, any direction. */
  readonly speed: number;
  /** True while the engine runs (someone at the wheel). */
  readonly running: boolean;
}

/** The revs a moving clutch lets a launching engine reach at full throttle, above idle. */
export const LAUNCH_FLARE = 0.22;
/** Below this speed (m/s) the clutch still slips on a launch. */
export const LAUNCH_SPEED = 4;

/**
 * The engine's revs as a share of its top revs, 0 to 1: idle plus the drivetrain's revs over
 * the band, and on a launch the flare of a slipping clutch.
 */
export function engineRevs(kind: EngineKind, input: EngineInput): number {
  if (!input.running) return 0;
  const idle = IDLE_SHARE[kind];
  const revs = Math.min(1, Math.max(0, input.revs));
  const driven = idle + (1 - idle) * revs;
  const slipping = Math.max(0, 1 - Math.abs(input.speed) / LAUNCH_SPEED);
  const flare = idle + LAUNCH_FLARE * Math.min(1, Math.max(0, input.throttle)) * slipping;
  return Math.min(1, Math.max(driven, flare));
}

/** Seconds the revs take to climb and to fall (the flywheel), as time constants. */
export const REVS_RISE_SECONDS = 0.09;
export const REVS_FALL_SECONDS = 0.2;

/** The revs one frame later, eased toward `target` by the flywheel. */
export function followRevs(current: number, target: number, dt: number): number {
  const tau = target > current ? REVS_RISE_SECONDS : REVS_FALL_SECONDS;
  const share = 1 - Math.exp(-Math.max(0, dt) / tau);
  return current + (target - current) * share;
}

/** How much quieter the engine is at idle than at the top of its revs, dB. */
export const ENGINE_REVS_DB = 7;
/** How much quieter it is off the throttle than under full load at the same revs, dB. */
export const ENGINE_LOAD_DB = 2.5;
/** The on-load layers' level fully off the throttle, under the off-load layer. */
const OFF_THROTTLE_ON_LEVEL = 0.35;
const OFF_THROTTLE_ANGLE = Math.acos(OFF_THROTTLE_ON_LEVEL);

/**
 * The engine's loudness at `revs` (0 to 1) and `throttle` (0 to 1), 1 at full throttle at the top
 * of the revs: the recordings are all at one loudness, so the revs and the load give the engine
 * its rise. A decibel step per share of the band from idle to the top, and a step more off the
 * throttle above idle (at idle the engine is never under load, so the pedal does not count).
 */
export function engineLoudness(kind: EngineKind, revs: number, throttle: number): number {
  if (!(revs > 0)) return 0;
  const idle = IDLE_SHARE[kind];
  const band = Math.min(1, Math.max(0, (revs - idle) / (1 - idle)));
  const load = Math.min(1, Math.max(0, throttle));
  const offLoad = (1 - load) * smoothstep(0, 0.15, band);
  return dbToGain(-ENGINE_REVS_DB * (1 - band) - ENGINE_LOAD_DB * offLoad);
}

/** One level and pitch per engine layer. */
export interface LayerMix {
  readonly level: Record<EngineLayer, number>;
  readonly rate: Record<EngineLayer, number>;
}

export function createLayerMix(): LayerMix {
  return {
    level: { idle: 0, low: 0, mid: 0, high: 0, offload: 0 },
    rate: { idle: 1, low: 1, mid: 1, high: 1, offload: 1 },
  };
}

function clampRate(rate: number): number {
  return Math.min(LAYER_RATE_RANGE[1], Math.max(LAYER_RATE_RANGE[0], rate));
}

function smoothstep(from: number, to: number, value: number): number {
  const t = Math.min(1, Math.max(0, (value - from) / (to - from)));
  return t * t * (3 - 2 * t);
}

/**
 * The engine layers at `revs` (0 to 1) and `load` (the throttle, 0 to 1), written into `out`:
 * the two layers either side of the revs crossfade with equal power, so the sum of their
 * squares is 1 and no seam is heard through a sweep; off the throttle above idle the on-load
 * layers drop back and the off-load layer comes in. All of them then follow `engineLoudness`.
 * Each layer's pitch is the revs over its recording's revs.
 */
export function engineLayerMix(
  kind: EngineKind,
  revs: number,
  load: number,
  out: LayerMix,
): LayerMix {
  const { level, rate } = out;
  for (const layer of ENGINE_LAYERS) level[layer] = 0;
  if (!(revs > 0)) return out;
  const throttle = Math.min(1, Math.max(0, load));
  // The crossfade between neighbouring recordings.
  let placed = false;
  for (let index = 0; index < LOAD_LAYERS.length - 1; index += 1) {
    const low = LOAD_LAYERS[index] ?? 'idle';
    const high = LOAD_LAYERS[index + 1] ?? 'high';
    const from = layerRevs(kind, low);
    const to = layerRevs(kind, high);
    if (revs <= to || index === LOAD_LAYERS.length - 2) {
      const t = Math.min(1, Math.max(0, (revs - from) / (to - from)));
      level[low] = Math.cos((t * Math.PI) / 2);
      level[high] = Math.sin((t * Math.PI) / 2);
      placed = true;
      break;
    }
  }
  if (!placed) level.high = 1;
  // Off the throttle the engine is driven by the wheels: the off-load layer carries the sound.
  const offShare =
    (1 - throttle) * smoothstep(layerRevs(kind, 'idle') + 0.06, layerRevs(kind, 'low'), revs);
  // An equal-power blend, so coasting is no quieter mid-way than either end; fully off the
  // throttle the on-load layers keep `OFF_THROTTLE_ON_LEVEL` under the off-load one.
  const angle = offShare * OFF_THROTTLE_ANGLE;
  const onLevel = Math.cos(angle);
  level.low *= onLevel;
  level.mid *= onLevel;
  level.high *= onLevel;
  level.offload = Math.sin(angle);
  // The revs and the load open the engine up (`engineLoudness`).
  const loudness = engineLoudness(kind, revs, throttle);
  for (const layer of ENGINE_LAYERS) {
    level[layer] *= loudness;
    rate[layer] = clampRate(revs / layerRevs(kind, layer));
  }
  return out;
}

// Tires.

/** The rolling loops of the tires (section B: tire-roll-*). */
export type TireSurface = 'asphalt' | 'gravel' | 'grass' | 'mud';
export const TIRE_SURFACES = [
  'asphalt',
  'gravel',
  'grass',
  'mud',
] as const satisfies readonly TireSurface[];

export function tireRollSlot(surface: TireSurface): SoundSlotId {
  return `tire-roll-${surface}`;
}

/** Wet grass or a wet farmyard is mud for the tires: from this wetness on. */
export const MUD_WETNESS = 0.45;

/** The rolling surface of a ground for the tires; soft ground turns to mud when wet. */
export function tireSurfaceOf(ground: GroundKind, wetness: number): TireSurface {
  switch (ground) {
    case 'asphalt':
    case 'paving':
    case 'path':
    case 'driveway':
    case 'deck':
      return 'asphalt';
    case 'shoulder':
    case 'track':
    case 'lake':
      return 'gravel';
    case 'earth':
      return wetness >= MUD_WETNESS ? 'mud' : 'gravel';
    case 'verge':
    case 'field':
      return wetness >= MUD_WETNESS ? 'mud' : 'grass';
  }
}

/** How loud each surface rolls at the same speed: gravel crunches, asphalt hums. */
export const SURFACE_LEVEL: Readonly<Record<TireSurface, number>> = {
  asphalt: 0.55,
  gravel: 0.9,
  grass: 0.6,
  mud: 0.75,
};

/** The speed (m/s) at which the rolling noise is full. */
export const TIRE_FULL_SPEED = 25;

/**
 * The level of one surface's rolling loop: its share of the wheels in contact with it (0 to
 * 1), times the surface's loudness, rising with the speed from walking pace.
 */
export function tireRollLevel(speed: number, surface: TireSurface, wheelShare: number): number {
  const moving = Math.abs(speed);
  const start = smoothstep(0.4, 3.5, moving);
  const body = 0.3 + 0.7 * Math.min(1, moving / TIRE_FULL_SPEED);
  return Math.min(1, Math.max(0, wheelShare)) * SURFACE_LEVEL[surface] * start * body;
}

/** The pitch of the rolling loops: the tread passes faster. */
export function tireRollRate(speed: number): number {
  return 0.8 + 0.45 * Math.min(1, Math.abs(speed) / 30);
}

/** Under braking the tires start to scrub at this share of their grip and squeal at the next. */
export const SCRUB_GRIP_FROM = 0.22;
export const SCRUB_GRIP_FULL = 0.8;
/** The loudest braking scrub, under a full slide. */
export const SCRUB_LEVEL = 0.75;

/**
 * The skid: the share of the grip the tires use past their hold (`tireGrip`, past 1 they
 * slide, in a hard turn or a launch), and under braking the scrub of tires working near their
 * limit: a firm stop on the pedal uses about a third of the grip and scrubs faintly, an
 * emergency stop uses most of it and squeals. Both come from the grip the wheels really use;
 * the brake pressure only says the scrub is a braking one.
 */
export function skidLevel(gripUsed: number, brakePressure: number, speed: number): number {
  const moving = Math.abs(speed);
  const slide = smoothstep(0.95, 1.3, gripUsed) * smoothstep(1.5, 6, moving);
  const working = Math.min(
    1,
    Math.max(0, (gripUsed - SCRUB_GRIP_FROM) / (SCRUB_GRIP_FULL - SCRUB_GRIP_FROM)),
  );
  const scrub =
    SCRUB_LEVEL * working * smoothstep(0.1, 0.6, brakePressure) * smoothstep(2.5, 8, moving);
  return Math.min(1, Math.max(slide, scrub));
}

/**
 * The seamless loop of a tire sliding or scrubbing on a surface: a rubber squeal on asphalt, a
 * crunching slide on gravel, a soft tearing slide on grass and mud. While a loop's files are
 * missing, its older one-shot stands in (`FALLBACKS` in `audio-mix.ts`).
 */
export function skidSlot(surface: TireSurface): SoundSlotId {
  switch (surface) {
    case 'asphalt':
      return 'tire-squeal-loop';
    case 'gravel':
      return 'tire-slide-gravel';
    case 'grass':
    case 'mud':
      return 'tire-slide-grass';
  }
}

/** The wind over the body: nothing at town pace, a rush on the open road. */
export function windLevel(speed: number): number {
  const share = smoothstep(7, 32, Math.abs(speed));
  return 0.8 * share ** 1.5;
}

export function windRate(speed: number): number {
  return 0.9 + 0.3 * Math.min(1, Math.abs(speed) / 35);
}

/**
 * The gearbox whine: strongest in reverse (straight cut gears) and in the low gears under
 * load, faint at a cruise.
 */
export function whineLevel(gear: string, speed: number, throttle: number): number {
  const moving = Math.abs(speed);
  if (gear === 'R') return 0.55 * smoothstep(0.3, 3, moving);
  const number = Number(gear);
  if (!Number.isInteger(number) || number < 1) return 0;
  const low = number <= 2 ? 1 : 0.45;
  return 0.3 * low * smoothstep(3, 20, moving) * (0.5 + 0.5 * Math.min(1, Math.max(0, throttle)));
}

export function whineRate(revs: number): number {
  return 0.6 + 0.9 * Math.min(1, Math.max(0, revs));
}

/** Vehicles that beep backing up: the heavy truck and the crane truck. */
export function beepsInReverse(kind: EngineKind): boolean {
  return kind === 'heavy-truck' || kind === 'crane';
}

/** What rattles on rough ground: the car's roof rack, the load bed of the others. */
export function rattleSlot(kind: EngineKind): SoundSlotId {
  return kind === 'car' ? 'roof-rack-rattle' : 'cargo-rattle';
}

/**
 * The rattle's level from the suspension's work (the mean speed of the springs, m/s, eased)
 * and the speed: rough ground shakes things, a smooth road does not.
 */
export function rattleLevel(springSpeed: number, speed: number): number {
  return 0.7 * smoothstep(0.08, 0.5, springSpeed) * smoothstep(1, 5, Math.abs(speed));
}

/** A spring compressing faster than this (m/s) is a bump worth hearing. */
export const BUMP_SPRING_SPEED = 0.55;
/** A spring this close to its full travel (m) on a fast compression bottoms out. */
export const BOTTOM_OUT_MARGIN = 0.015;
/** Seconds all wheels must be off the ground before touching down is a landing. */
export const AIRTIME_SECONDS = 0.22;

/** The level of a bump from the spring's compression speed. */
export function bumpLevel(springSpeed: number): number {
  return 0.25 + 0.75 * smoothstep(BUMP_SPRING_SPEED, 2.2, springSpeed);
}

/** The level of a landing from the seconds in the air. */
export function landingLevel(airtime: number): number {
  return 0.35 + 0.65 * smoothstep(AIRTIME_SECONDS, 0.9, airtime);
}
