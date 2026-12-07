import { forwardOf, type Place } from '../world-layout.ts';
import type { PlayerClip } from './player-clips.ts';

/**
 * The player in water (presentation only; nothing here reaches the chain or knows the lakebed's
 * contents): how deep the player stands, whether it wades or swims, how fast it moves there,
 * how the floating body rides the surface, how wet the clothes are, and which clip the figure
 * plays. The depth of the water decides everything, as for a real person:
 *
 * - ankle to mid shin (`shallow`): the walk and the run, a little slower;
 * - mid shin to the hips (`wade`): the wade clip, slower, the legs pushing the water;
 * - the hips to the chest (`deep`): a slow wade with the arms raised a little;
 * - from the chest down (`swim`): surface swimming, the head above the water (no diving), in
 *   every lake alike: the depth is the real surface over the bed under the player.
 *
 * The numbers are the player model's (A-043, 1.75 m: knees at 0.52 m, the waist at 0.92 m, the
 * chest at 1.14 m, the chin at 1.45 m) and its swim clips (`SWIM_WATERLINE_METERS`). Pure.
 */

export type WaterMode = 'dry' | 'shallow' | 'wade' | 'deep' | 'swim';

/**
 * The water line of the swim clips, in meters above the figure's root: the client floats the
 * root this far under the surface, and every swim clip keeps the chin just above it
 * (player-character.py, SWIM_WATERLINE).
 */
export const SWIM_WATERLINE_METERS = 1.4;

/** Water this deep over the feet (meters) starts each wading mode, in order. */
export const SHALLOW_FROM = 0.08;
export const WADE_FROM = 0.3;
export const DEEP_FROM = 0.85;
/** A wading mode ends this much shallower than it starts, so a depth near a bound never flickers. */
export const MODE_HYSTERESIS = 0.05;
/**
 * The player swims where the bed lies this far under the surface (the water up to the chest:
 * a person pushes off and swims rather than walk on the bed, bug 137), and stands up again
 * where it is less than `SWIM_LEAVE_DEPTH` deep, so a depth near the bound never flickers.
 */
export const SWIM_ENTER_DEPTH = 1.1;
export const SWIM_LEAVE_DEPTH = 0.95;
/**
 * In water shallower than the swim clips' water line the body rests on the bed and the figure
 * is drawn lower by the difference (`swimFigureDrop`), so its chin stays on the surface and the
 * kicking legs reach into the bed; the drop eases in and out at this speed (meters per second)
 * as the swimmer goes in and stands up.
 */
export const FIGURE_DROP_SPEED = 1.2;

/** The top speeds of each mode, in meters per second: walking and with the run binding held. */
export const WATER_SPEEDS: Readonly<Record<Exclude<WaterMode, 'dry'>, readonly [number, number]>> =
  {
    shallow: [1.3, 3],
    wade: [1, 1.6],
    deep: [0.65, 0.9],
    // The breaststroke and the heads-up crawl.
    swim: [0.9, 1.5],
  };

/** How fast a swimmer speeds up and slows down, in meters per second squared: water holds. */
export const SWIM_ACCELERATION = 2.2;
export const SWIM_DECELERATION = 1.6;
/** How fast a swimmer turns to the way it swims, in radians per second. */
export const SWIM_TURN_SPEED = 2.6;
/**
 * The stroke on Space (bug 137): a swimmer kicks and pulls once, the body bobs up out of the
 * float (`STROKE_RISE_SPEED`, meters per second up, about 9 cm at the top of the bob) and glides
 * a little forward (`STROKE_SURGE`, meters per second added along the heading, up to the
 * crawl's speed). A stroke at most every `STROKE_SECONDS`.
 */
export const STROKE_RISE_SPEED = 1.2;
export const STROKE_SURGE = 0.7;
export const STROKE_SECONDS = 0.6;
/** The float spring: its angular frequency (critically damped), per second. */
export const FLOAT_FREQUENCY = 5;
/** The fastest a swimmer rises toward the surface, in meters per second. */
export const FLOAT_RISE_SPEED = 1.6;
/** A gentle bob of the floating body over the clips' own: its height and its frequency. */
export const BOB_METERS = 0.012;
export const BOB_HERTZ = 0.42;

/** Clothes stay dark this long after the player leaves the water, in seconds. */
export const DRY_SECONDS = 75;
/** How fast clothes soak while in water: full wetness from dry in about a third of a second. */
const SOAK_RATE = 3;
/** The wet line reaches this far above the water line on the body (splashes, the soaked cloth). */
const WET_LINE_RISE = 0.06;
/** A swimmer is wet up to here on the body (below the hair). */
const SWIM_WET_LINE = 1.5;

/** The clip speeds the water clips are authored at (player-character.py WADE_SPEED and the rest). */
export const WADE_CLIP_SPEED = 0.9;
export const SWIM_CLIP_SPEED = 0.9;
export const SWIM_FAST_CLIP_SPEED = 1.5;
/** Below this ground speed the figure stands or treads water. */
const MOVING_SPEED = 0.15;

/** The order of the wading modes, shallowest first. */
const WADING: readonly (readonly [Exclude<WaterMode, 'dry' | 'swim'>, number])[] = [
  ['shallow', SHALLOW_FROM],
  ['wade', WADE_FROM],
  ['deep', DEEP_FROM],
];

function wadingMode(previous: WaterMode, immersion: number): WaterMode {
  let mode: WaterMode = 'dry';
  for (const [candidate, from] of WADING) {
    // A mode the player is in, or a deeper one, holds until the water is a margin shallower.
    const holding = rank(previous) >= rank(candidate);
    if (immersion >= from - (holding ? MODE_HYSTERESIS : 0)) mode = candidate;
  }
  return mode;
}

function rank(mode: WaterMode): number {
  return ['dry', 'shallow', 'wade', 'deep', 'swim'].indexOf(mode);
}

/**
 * The mode for this step.
 *
 * @param immersion How deep the water is over the feet, in meters (0 or less on dry land).
 * @param depth How deep the water is over the bed under the player, in meters; undefined where
 *   the bed is not known (then the feet tell).
 */
export function nextWaterMode(
  previous: WaterMode,
  immersion: number,
  depth: number | undefined,
): WaterMode {
  const bed = depth ?? immersion;
  if (previous === 'swim' ? bed >= SWIM_LEAVE_DEPTH : bed >= SWIM_ENTER_DEPTH) return 'swim';
  // Leaving the swim, the feet go down to the bed: the bed's depth is the wading depth.
  return wadingMode(previous === 'swim' ? 'deep' : previous, previous === 'swim' ? bed : immersion);
}

/**
 * The top ground speed in a mode, for the dry pace of the on foot rig (`pace` between the walk,
 * `walk`, and the run, `run`, as `pace.ts` eases it): the same share of the way from the mode's
 * walking speed to its running speed. On dry land the pace itself.
 */
export function waterTopSpeed(mode: WaterMode, pace: number, walk: number, run: number): number {
  if (mode === 'dry') return pace;
  const [slow, fast] = WATER_SPEEDS[mode];
  const share = run > walk ? Math.min(1, Math.max(0, (pace - walk) / (run - walk))) : 0;
  return slow + (fast - slow) * share;
}

/** Where a floating body's root rides, in meters: under the surface by the water line, bobbing. */
export function floatHeight(level: number, seconds: number): number {
  return level - SWIM_WATERLINE_METERS + BOB_METERS * Math.sin(2 * Math.PI * BOB_HERTZ * seconds);
}

/**
 * How far below its body the figure of a swimmer is drawn, in meters: where the bed is too high
 * for the float (`floatHeight`, the clips' water line), the body rests just over the bed and the
 * figure goes down to where it would float. 0 in water deep enough to float freely.
 */
export function swimFigureDrop(level: number, bed: number): number {
  return Math.max(0, bed + SWIM_BED_CLEARANCE - (level - SWIM_WATERLINE_METERS));
}

/** A swimmer's body never goes closer to the bed than this, in meters. */
export const SWIM_BED_CLEARANCE = 0.02;

/** The figure's drop after `dt` seconds, eased toward `target` at `FIGURE_DROP_SPEED`. */
export function nextFigureDrop(drop: number, target: number, dt: number): number {
  const step = FIGURE_DROP_SPEED * Math.max(0, dt);
  if (Math.abs(target - drop) <= step) return target;
  return drop + Math.sign(target - drop) * step;
}

/** A floating body's height and vertical speed. */
export interface FloatMotion {
  readonly y: number;
  readonly vy: number;
}

/**
 * One step of the float: a critically damped spring toward `target`, so a swimmer who dropped in
 * dips under by its momentum and comes back up without bouncing, never rising faster than
 * `FLOAT_RISE_SPEED`.
 */
export function floatStep(motion: FloatMotion, target: number, dt: number): FloatMotion {
  const step = Math.max(0, dt);
  const w = FLOAT_FREQUENCY;
  const accel = w * w * (target - motion.y) - 2 * w * motion.vy;
  const vy = Math.min(FLOAT_RISE_SPEED, motion.vy + accel * step);
  return { y: motion.y + vy * step, vy };
}

/**
 * How big the splash is when the player goes into the water, 0 to 1: a step in at a walk is a
 * small one, a run in is bigger, a drop from a dock the biggest.
 */
export function splashStrength(groundSpeed: number, fallSpeed: number): number {
  const strength = (Math.max(0, groundSpeed) * 0.35 + Math.max(0, fallSpeed) * 0.6) / 4;
  return Math.min(1, Math.max(0.15, strength));
}

/**
 * The ground velocity of a swimmer just after a stroke: the glide is added along `heading`, and
 * the result never swims faster than the crawl.
 */
export function strokeVelocity(velocity: Place, heading: number): Place {
  const ahead = forwardOf(heading);
  const x = velocity.x + ahead.x * STROKE_SURGE;
  const z = velocity.z + ahead.z * STROKE_SURGE;
  const speed = Math.hypot(x, z);
  const top = WATER_SPEEDS.swim[1];
  if (speed <= top) return { x, z };
  return { x: (x / speed) * top, z: (z / speed) * top };
}

/** How wet the clothes are: up to `line` meters above the feet, by `amount` (0 dry, 1 soaked). */
export interface Wetness {
  readonly line: number;
  readonly amount: number;
}

export const DRY: Wetness = { line: 0, amount: 0 };

/**
 * The wetness after `dt` seconds: in the water the clothes soak up to the water line (a
 * swimmer up to the neck), and the line never drops while wet; out of it they dry over
 * `DRY_SECONDS`, and a dry body starts over.
 */
export function nextWetness(
  wetness: Wetness,
  mode: WaterMode,
  immersion: number,
  dt: number,
): Wetness {
  const step = Math.max(0, dt);
  if (mode !== 'dry') {
    const reach = mode === 'swim' ? SWIM_WET_LINE : Math.max(0, immersion) + WET_LINE_RISE;
    const line = wetness.amount > 0 ? Math.max(wetness.line, reach) : reach;
    return { line, amount: Math.min(1, wetness.amount + SOAK_RATE * step) };
  }
  const amount = Math.max(0, wetness.amount - step / DRY_SECONDS);
  return amount === 0 ? DRY : { line: wetness.line, amount };
}

/** The clip the water asks for, and how fast it plays (1 as authored). */
export interface WaterClip {
  readonly clip: PlayerClip;
  readonly timeScale: number;
}

/**
 * The clip of the figure in the water, or undefined where the figure plays its dry clips (on
 * land and in shallow water: the walk and the run carry on there). Climbing out plays
 * `climb_out`, posed by the rig's clock; swimming treads water standing still, swims the
 * breaststroke, and the heads-up crawl with the run binding; wading plays the wade at the ground
 * speed, so its soles stay planted, and stands in place.
 */
export function waterClip(
  mode: WaterMode,
  climbing: boolean,
  groundSpeed: number,
  running: boolean,
): WaterClip | undefined {
  if (climbing) return { clip: 'climb_out', timeScale: 0 };
  const speed = Number.isFinite(groundSpeed) ? Math.max(0, groundSpeed) : 0;
  if (mode === 'swim') {
    if (speed < MOVING_SPEED) return { clip: 'swim_idle', timeScale: 1 };
    if (running && speed > SWIM_CLIP_SPEED) {
      return { clip: 'swim_fast', timeScale: clampScale(speed / SWIM_FAST_CLIP_SPEED) };
    }
    return { clip: 'swim', timeScale: clampScale(speed / SWIM_CLIP_SPEED) };
  }
  if (mode === 'wade' || mode === 'deep') {
    if (speed < MOVING_SPEED) return { clip: 'idle', timeScale: 1 };
    return { clip: 'wade', timeScale: Math.min(2, speed / WADE_CLIP_SPEED) };
  }
  return undefined;
}

function clampScale(scale: number): number {
  return Math.min(1.4, Math.max(0.6, scale));
}

/**
 * How far the upper arms turn out from the body in deep water (radians), on top of the wade
 * clip's own: arms held up a little over the water for balance.
 */
export const DEEP_ARM_ANGLE = (12 * Math.PI) / 180;

/**
 * What threw the last splash: going into the water (`entry`), a jump's push-off or landing in it
 * (`jump`), or a swim stroke (`stroke`). The effects draw them alike; the sounds differ.
 */
export type SplashKind = 'entry' | 'jump' | 'stroke';

/** What the on foot rig writes each step about the player in the water, for the figure and effects. */
export interface PlayerWater {
  mode: WaterMode;
  /** The water surface at the player, or NaN on dry land. */
  level: number;
  /** Water over the feet, in meters; 0 on dry land. */
  immersion: number;
  /** Seconds into climbing out, or -1 while not climbing. */
  climbSeconds: number;
  /** How far below the body the figure is drawn (`swimFigureDrop`), in meters. */
  drop: number;
  /** The run binding is held (the crawl instead of the breaststroke). */
  running: boolean;
  wetness: Wetness;
  /** Counts the splashes the player threw (going in, jumps, strokes), with the size of the last. */
  splashes: number;
  splash: number;
  /** What threw the last splash. */
  splashKind: SplashKind;
  /** Where the last splash was, on the surface. */
  splashX: number;
  splashZ: number;
}

export const playerWater: PlayerWater = {
  mode: 'dry',
  level: Number.NaN,
  immersion: 0,
  climbSeconds: -1,
  drop: 0,
  running: false,
  wetness: DRY,
  splashes: 0,
  splash: 0,
  splashKind: 'entry',
  splashX: 0,
  splashZ: 0,
};

/** Throws a splash of `strength` (0 to 1) at a point on the surface: the effects and sounds read it. */
export function noteSplash(kind: SplashKind, strength: number, x: number, z: number): void {
  playerWater.splashes += 1;
  playerWater.splash = Math.min(1, Math.max(0, strength));
  playerWater.splashKind = kind;
  playerWater.splashX = x;
  playerWater.splashZ = z;
}

/** True while the player swims or climbs out: no vehicle, no inventory actions, no casting. */
export function isSwimming(): boolean {
  return playerWater.mode === 'swim' || playerWater.climbSeconds >= 0;
}

/**
 * Seconds between the rings that spread from the body on the surface, or undefined where none
 * do (on land, standing in shallow water): a moving body leaves them faster than a still one,
 * and a swimmer's arms stir the water even while it treads.
 */
export function wakeInterval(mode: WaterMode, groundSpeed: number): number | undefined {
  const moving = Number.isFinite(groundSpeed) && groundSpeed > MOVING_SPEED;
  switch (mode) {
    case 'dry':
      return undefined;
    case 'shallow':
      return moving ? 0.4 : undefined;
    case 'wade':
    case 'deep':
      return moving ? 0.26 : 0.9;
    case 'swim':
      return moving ? 0.2 : 0.55;
  }
}
