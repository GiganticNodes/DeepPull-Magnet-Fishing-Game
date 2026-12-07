import type { TierIndex, ToolClass } from '@deeppull/game-data';

import type { SoundSlotId } from '../../assets/manifest.ts';
import type { SynthSound } from './reward-synth.ts';

/**
 * The mix of fishing and of rewards (bug 157: "the splash, the find, and the 'yes' are too quiet,
 * there is no psychological effect"). Pure.
 *
 * Measured (`progress.md` of bug 157): the asset pipeline normalizes effects to about -26 to
 * -32 LUFS, and the effects bus sits 14 dB under its files at the default settings (slider 0.7
 * squared, the bus trim 0.5, master 0.8 squared, the output trim +2 dB). So the whole fishing
 * set reached the speakers at about -40 to -60 LUFS, while a spoken line sits near -22 and the
 * engine at full throttle near -31: whoever sets the volume for the voices hardly hears a catch.
 * The splash also faded with the distance of the landing (an inverse rolloff from 8 m, so a
 * throw of 20 to 48 m lost 9 to 16 dB) under heavy rain at full strength.
 *
 * The fix keeps the files and the bus balance of agent 107 and lifts what matters:
 *
 * - `SLOT_GAIN_DB`: the decibels each listed slot plays over its category, from the measured
 *   momentary loudness of its files to a target at the speakers (the "after" column of the
 *   bug's table). The effects limiter and the master limiter (-1 dBFS) catch the peaks.
 * - `SLOT_DUCK`: stings duck the bed (music and ambience, the rain included) while they ring,
 *   deeper and longer as the tier rises, then let it come back smoothly.
 * - `SPLASH_HERO`: the splash keeps at least `floor` of its level whatever the distance.
 * - Tier stings: the jingle of the tier grows from Junk to Legendary, with a sparkle and a deep
 *   hit laid under the higher tiers (`stingLayers`).
 * - The angler's reaction matches the find: none for Junk and Common, a small "yes" for an
 *   Uncommon or a container, an excited one from Rare up (`catchReaction`).
 * - Coins tick as a value shows, more for a bigger value (`coinTicks`).
 */

/** Decibels each slot plays over its category gain (missing: 0 dB). */
export const SLOT_GAIN_DB: Readonly<Partial<Record<SoundSlotId, number>>> = {
  // The cast.
  'rope-swing': 8,
  'crane-creak': 7,
  'line-whizz': 9,
  'splash-small': 12,
  'splash-medium': 10.5,
  'splash-large': 8,
  splash: 10.5,
  'underwater-thunk': 8,
  // The result.
  'magnet-latch': 9.5,
  'metal-clang': 5.5,
  'item-surface': 11,
  'item-drip': 5.5,
  'cargo-drop': 7,
  'item-rattle-in-hand': 9,
  // The stings: louder as the tier rises (files all at -22 LUFS, momentary -20 to -14).
  'jingle-junk': 3,
  'jingle-common': 3,
  'jingle-uncommon': 6.5,
  'jingle-rare': 7.5,
  'jingle-epic': 6.5,
  'jingle-legendary': 7,
  // The angler.
  'player-cheer': 16,
  'player-sigh': 7,
  'player-effort': 9.5,
  'player-startled': 9.5,
  // Failures: clear, never harsh.
  'magnet-empty': 6.5,
  'strain-almost': 8,
  'strain-heavy': 8,
  'strain-immovable': 8,
  'cable-snap': 9.5,
  'cable-strain': 7,
  'hazard-alarm': 8.5,
  'hazard-explosion': 7.5,
  'hazard-defuse': 8,
  'cargo-full': 12,
  // Containers, scans, and maps.
  'container-rattle': 7,
  'hinge-creak': 7,
  'safe-door': 7,
  'map-unfold': 10,
  'detector-metal': 11,
  'detector-valuable': 12,
  'detector-empty': 9,
  // Coins, upgrades, missions, the museum.
  sell: 10.5,
  buy: 9.5,
  scale: 5,
  'level-up': 14,
  'mission-complete': 6,
  'plaque-fanfare': 6,
  'set-complete': 7,
  'badge-unlocked': 4.5,
  stamp: 12,
  'case-glass': 12,
  'cosmetic-equip': 10,
  'tx-success': 8,
};

/** The linear gain of a slot over its category. */
export function slotGain(id: SoundSlotId): number {
  const db = SLOT_GAIN_DB[id];
  return db === undefined || db === 0 ? 1 : 10 ** (db / 20);
}

/**
 * A duck of the bed (music and ambience) under a moment: the bed falls to `depth` over `attack`
 * seconds, stays there for `hold`, and comes back over `release`.
 */
export interface BedDuck {
  readonly depth: number;
  readonly attack: number;
  readonly hold: number;
  readonly release: number;
}

/** A duck placed on the audio clock: it starts at `start` seconds. */
export interface TimedDuck extends BedDuck {
  readonly start: number;
}

/** When a duck is over: the bed is back at full level. */
export function duckEnd(duck: TimedDuck): number {
  return duck.start + duck.attack + duck.hold + duck.release;
}

/** The gain of one duck at `t` seconds. */
export function duckEnvelope(duck: TimedDuck, t: number): number {
  const depth = Math.min(1, Math.max(0, duck.depth));
  const local = t - duck.start;
  if (local <= 0) return 1;
  if (local < duck.attack) return 1 - (1 - depth) * (local / duck.attack);
  const holdEnd = duck.attack + duck.hold;
  if (local <= holdEnd) return depth;
  if (local < holdEnd + duck.release)
    return depth + (1 - depth) * ((local - holdEnd) / duck.release);
  return 1;
}

/** The gain of the bed at `t` under every duck: the deepest one wins. */
export function duckGainAt(ducks: readonly TimedDuck[], t: number): number {
  let gain = 1;
  for (const duck of ducks) gain = Math.min(gain, duckEnvelope(duck, t));
  return gain;
}

/** The ducks still shaping the bed at `now`. */
export function liveDucks(ducks: readonly TimedDuck[], now: number): TimedDuck[] {
  return ducks.filter((duck) => duckEnd(duck) > now);
}

/** One point of the bed's automation: reach `gain` at `time` along a straight line. */
export interface DuckPoint {
  readonly time: number;
  readonly gain: number;
}

/**
 * The automation of the bed after `now` under `ducks`: straight ramps between every corner of
 * every envelope (the deepest wins at each corner), ending at full level. Pure.
 */
export function duckSchedule(ducks: readonly TimedDuck[], now: number): DuckPoint[] {
  const times = new Set<number>();
  for (const duck of ducks) {
    const corners = [
      duck.start,
      duck.start + duck.attack,
      duck.start + duck.attack + duck.hold,
      duckEnd(duck),
    ];
    for (const corner of corners) if (corner > now) times.add(corner);
  }
  return [...times].sort((a, b) => a - b).map((time) => ({ time, gain: duckGainAt(ducks, time) }));
}

/** The duck each sting brings with it, played by the engine with the slot. */
export const SLOT_DUCK: Readonly<Partial<Record<SoundSlotId, BedDuck>>> = {
  'jingle-junk': { depth: 0.85, attack: 0.05, hold: 0.7, release: 0.8 },
  'jingle-common': { depth: 0.75, attack: 0.05, hold: 1, release: 1 },
  'jingle-uncommon': { depth: 0.65, attack: 0.05, hold: 1, release: 1.2 },
  'jingle-rare': { depth: 0.5, attack: 0.06, hold: 1.7, release: 1.5 },
  'jingle-epic': { depth: 0.4, attack: 0.06, hold: 2.2, release: 1.8 },
  'jingle-legendary': { depth: 0.3, attack: 0.08, hold: 2.8, release: 2.2 },
  'mission-complete': { depth: 0.6, attack: 0.06, hold: 1.3, release: 1.2 },
  'plaque-fanfare': { depth: 0.55, attack: 0.06, hold: 1.8, release: 1.5 },
  'set-complete': { depth: 0.5, attack: 0.06, hold: 2.3, release: 1.8 },
  'badge-unlocked': { depth: 0.7, attack: 0.05, hold: 1, release: 1 },
  'level-up': { depth: 0.7, attack: 0.05, hold: 0.8, release: 1 },
  'player-cheer': { depth: 0.7, attack: 0.04, hold: 0.7, release: 0.8 },
  'hazard-explosion': { depth: 0.6, attack: 0.02, hold: 0.8, release: 1.5 },
  sell: { depth: 0.75, attack: 0.05, hold: 1.2, release: 1 },
};

/** The bed duck of the cast, from the release through the splash; `hold` is set per throw. */
export const CAST_DUCK: Omit<BedDuck, 'hold'> = { depth: 0.6, attack: 0.25, release: 1.4 };
/** Seconds the cast's duck stays after the splash. */
export const CAST_DUCK_AFTER_SPLASH = 1;
/** While the line works (tightening, pulling, stuck), kept up a little at a time. */
export const PULL_DUCK: BedDuck = { depth: 0.72, attack: 0.4, hold: 0.8, release: 1.2 };
/** How often the pull's duck is asked again while the line works, seconds. */
export const PULL_DUCK_EVERY = 0.5;
/** The result coming up: the find is the loudest thing for a moment. */
export const SURFACE_DUCK: BedDuck = { depth: 0.55, attack: 0.15, hold: 3.6, release: 1.6 };
/** A result that is no find (empty, stuck, a blast): a lighter duck, never a punishment. */
export const MISS_DUCK: BedDuck = { depth: 0.75, attack: 0.15, hold: 1.6, release: 1.2 };

/**
 * A positional sound that never fades below a share of its level: a linear rolloff from
 * `refDistance` to `maxDistance` down to `floor` (a Web Audio panner's linear model with a
 * rolloff factor of `1 - floor`).
 */
export interface DistanceFloor {
  readonly refDistance: number;
  readonly maxDistance: number;
  readonly floor: number;
}

/** The splash of the magnet: about 3 dB down at the far end of the longest throw, never more. */
export const SPLASH_HERO: DistanceFloor = { refDistance: 10, maxDistance: 40, floor: 0.7 };
/** The thunk on the bed and the surface break: heard from the shore, a little softer far out. */
export const MAGNET_HERO: DistanceFloor = { refDistance: 8, maxDistance: 40, floor: 0.55 };

/** The gain of a hero sound `distance` meters from the ears. */
export function floorDistanceGain(distance: number, settings: DistanceFloor): number {
  const { refDistance, maxDistance, floor } = settings;
  const d = Math.min(maxDistance, Math.max(refDistance, distance));
  return 1 - (1 - floor) * ((d - refDistance) / Math.max(1e-6, maxDistance - refDistance));
}

/** The gain of an ordinary positional sound (Web Audio's inverse model, rolloff 1). */
export function inverseDistanceGain(distance: number, refDistance: number): number {
  return refDistance / (refDistance + Math.max(0, distance - refDistance));
}

/** The splash of a magnet by its class: its slot, pitch, and the weight of the plunge under it. */
export interface SplashSound {
  readonly id: SoundSlotId;
  readonly rate: number;
  /** The level of the synthesized plunge under the splash, 0 to 1. */
  readonly plunge: number;
}

export function splashOf(tool: ToolClass): SplashSound {
  switch (tool) {
    case 1:
      return { id: 'splash-small', rate: 1.04, plunge: 0.3 };
    case 2:
      return { id: 'splash-medium', rate: 1, plunge: 0.5 };
    case 3:
      // The heavy truck's magnet: the medium splash, lower and with more weight.
      return { id: 'splash-medium', rate: 0.88, plunge: 0.75 };
    case 4:
      return { id: 'splash-large', rate: 0.95, plunge: 1 };
  }
}

/** The layers under a tier's jingle, 0 to 1: the sparkle and the deep hit. */
export interface StingLayers {
  readonly shimmer: number;
  readonly boom: number;
}

const STING_LAYERS: Readonly<Record<TierIndex, StingLayers>> = {
  0: { shimmer: 0, boom: 0 },
  1: { shimmer: 0, boom: 0 },
  2: { shimmer: 0.3, boom: 0 },
  3: { shimmer: 0.6, boom: 0 },
  4: { shimmer: 0.85, boom: 0.65 },
  5: { shimmer: 1, boom: 1 },
};

export function stingLayers(tier: TierIndex): StingLayers {
  return STING_LAYERS[tier];
}

/** One synthesized part of a moment, `delay` seconds after the sound it is laid under. */
export interface SynthPart {
  readonly sound: SynthSound;
  readonly variant: number;
  readonly gain: number;
  readonly delay: number;
}

/** The levels of the layers under a sting, at their fullest. */
export const SHIMMER_LEVEL = 0.55;
export const BOOM_LEVEL = 0.8;

/** The synthesized parts under a tier's jingle: the deep hit with it, the sparkle just after. */
export function stingParts(tier: TierIndex): SynthPart[] {
  const { shimmer, boom } = STING_LAYERS[tier];
  const parts: SynthPart[] = [];
  if (boom > 0) parts.push({ sound: 'boom', variant: 0, gain: BOOM_LEVEL * boom, delay: 0 });
  if (shimmer > 0) {
    parts.push({ sound: 'shimmer', variant: tier % 2, gain: SHIMMER_LEVEL * shimmer, delay: 0.05 });
  }
  return parts;
}

/** The tier whose jingle a slot is, or undefined for any other slot. */
export function jingleTier(id: SoundSlotId): TierIndex | undefined {
  switch (id) {
    case 'jingle-junk':
      return 0;
    case 'jingle-common':
      return 1;
    case 'jingle-uncommon':
      return 2;
    case 'jingle-rare':
      return 3;
    case 'jingle-epic':
      return 4;
    case 'jingle-legendary':
      return 5;
    default:
      return undefined;
  }
}

/** The synthesized coins of a value: one clink per tick, at most `max` of them. */
export function coinParts(value: number, max = MAX_COIN_TICKS): (SynthPart & { rate: number })[] {
  return coinTicks(value, max).map((tick, index) => ({
    sound: 'coin',
    variant: index,
    gain: COIN_LEVEL * tick.gain,
    delay: tick.delay,
    rate: tick.rate,
  }));
}

/** The angler's reaction to a find: a slot, its level, its pitch, and when after the jingle. */
export interface Reaction {
  readonly id: SoundSlotId;
  readonly gain: number;
  readonly rate: number;
}

/** What was found, as the reaction reads it: an item's tier, or a container still closed. */
export type Find = TierIndex | 'container';

/**
 * How the angler reacts: Junk and Common pass in silence, an Uncommon or a container gets a small
 * pleased "yes", a Rare a clear one, and Epic and Legendary an excited one, higher and louder.
 */
export function catchReaction(find: Find): Reaction | undefined {
  switch (find) {
    case 0:
    case 1:
      return undefined;
    case 2:
      return { id: 'player-cheer', gain: 0.45, rate: 0.98 };
    case 'container':
      return { id: 'player-cheer', gain: 0.5, rate: 1 };
    case 3:
      return { id: 'player-cheer', gain: 0.8, rate: 1 };
    case 4:
      return { id: 'player-cheer', gain: 0.92, rate: 1.03 };
    case 5:
      return { id: 'player-cheer', gain: 1, rate: 1.06 };
  }
}

/** One coin of a value's ticks. */
export interface CoinTick {
  /** Seconds after the first. */
  readonly delay: number;
  readonly gain: number;
  readonly rate: number;
}

/** The most coins ticked for one value. */
export const MAX_COIN_TICKS = 12;

/**
 * The coins that tick as a value shows: one for a few coins, more for a bigger value (about two
 * and a half more for every tenfold), quickening and rising a little in pitch like coins poured
 * onto a counter. Nothing for no value.
 */
export function coinTicks(value: number, max = MAX_COIN_TICKS): CoinTick[] {
  if (!Number.isFinite(value) || value <= 0) return [];
  const count = Math.max(1, Math.min(max, 1 + Math.round(Math.log10(Math.max(1, value)) * 2.5)));
  const ticks: CoinTick[] = [];
  let delay = 0;
  for (let index = 0; index < count; index += 1) {
    const share = count === 1 ? 0 : index / (count - 1);
    ticks.push({ delay, gain: 0.9 - 0.3 * share, rate: 1 + 0.08 * share });
    delay += 0.075 * 0.92 ** index;
  }
  return ticks;
}

/** The level of the synthesized coin clink, 0 to 1 (its render peaks at -6 dBFS). */
export const COIN_LEVEL = 0.32;

/** The continuous sounds of the rig (bubbles, reel, winch, creak, drip) over their files, dB. */
export const FISHING_LOOP_GAIN_DB = 10;

/** The tension of the line as a pull goes on: the creak's level and pitch climb, then hold. */
export interface Tension {
  readonly creak: number;
  readonly rate: number;
}

/** Seconds of pulling until the tension stops climbing. */
export const TENSION_SECONDS = 6;

/**
 * The tension after `seconds` of pulling, written into `out` (a frame's scratch, so the rig
 * allocates nothing per frame) and returned.
 */
export function pullTension(
  seconds: number,
  out: { creak: number; rate: number } = { creak: 0, rate: 0 },
): Tension {
  const share = Math.min(1, Math.max(0, seconds / TENSION_SECONDS));
  const eased = share * (2 - share);
  out.creak = 0.3 + 0.35 * eased;
  out.rate = 0.92 + 0.14 * eased;
  return out;
}

/**
 * The reel's level through one pull of the hands: loud while a hand draws the rope in, low while
 * the hands change, as the line moves (`line-path.ts`: `sin^2` over `STROKE_SECONDS`).
 */
export function strokeLevel(clock: number, strokeSeconds: number, base: number): number {
  const pull = Math.sin((Math.PI * clock) / strokeSeconds) ** 2;
  return base * (0.35 + 0.65 * pull);
}

/**
 * The heartbeat while a long pull waits for its result: silent for its first seconds, then a
 * soft beat that quickens and swells (the same for every cast: nothing is known yet). Returns the
 * seconds between beats and the level, or undefined while silent.
 */
export const HEARTBEAT_AFTER_SECONDS = 2.5;

export function heartbeat(
  pullSeconds: number,
): { readonly period: number; readonly level: number } | undefined {
  if (pullSeconds < HEARTBEAT_AFTER_SECONDS) return undefined;
  const share = Math.min(1, (pullSeconds - HEARTBEAT_AFTER_SECONDS) / 8);
  const bpm = 68 + 28 * share;
  return { period: 60 / bpm, level: 0.35 + 0.35 * share };
}
