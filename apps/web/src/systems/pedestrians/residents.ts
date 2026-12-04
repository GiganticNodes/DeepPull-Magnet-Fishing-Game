import { modelSlotOf, type ModelSlotId } from '../../assets/manifest.ts';
import { CHARACTER_SLOTS } from '../../entities/characters/roster.ts';
import type { Quality } from '../quality.ts';
import { RAINING_THRESHOLD } from '../weather/weather.ts';
import type { PlaceKind } from '../traffic/traffic-spawn.ts';

/**
 * The residents who walk the verges of Town and the settlements (presentation only): how many
 * are out where the player is, and how one answers the player or a car coming close. Pure; the
 * scene reads only public, local facts (the player's place, the clock, the weather), never game
 * state (CLAUDE.md section 9).
 *
 * Residents are generic people, never the characters of the quests: the merchant, the curator,
 * the mechanic, the fuel attendant, the street vendor, the kid, and the angler keep their posts
 * and are never copied or recoloured into a crowd. No generic resident model exists yet, so
 * `RESIDENT_MODELS` is empty and no resident walks until the asset batch delivers them.
 */

/**
 * The model slots residents may use: generic townspeople with walk, idle, talk, and sit clips.
 * Empty until their models exist (see the asset request in `docs/STATUS.md`).
 */
export const RESIDENT_MODELS: readonly ModelSlotId[] = [];

/** The resident models that can be drawn now: shipped, and never a quest character's. */
export function residentModels(
  candidates: readonly ModelSlotId[] = RESIDENT_MODELS,
): readonly ModelSlotId[] {
  const characters = new Set<ModelSlotId>(Object.values(CHARACTER_SLOTS));
  return candidates.filter((id) => !characters.has(id) && modelSlotOf(id).available);
}

/** The most residents near the player at once, per quality preset. */
export const PEDESTRIAN_CAP: Readonly<Record<Quality, number>> = { low: 6, medium: 10, high: 15 };

/** Share of the cap by place: a busy Town, a few in a settlement, nobody on the open road. */
export const PEDESTRIAN_DENSITY: Readonly<Record<PlaceKind, number>> = {
  town: 1,
  settlement: 0.35,
  road: 0,
  lake: 0,
  wild: 0,
};

/** Share of the residents still out at full night. */
export const NIGHT_SHARE = 0.3;
/** The rain sends residents home from this much rain on, all of them at `RAINING_THRESHOLD`. */
const RAIN_FROM = 0.2;

/**
 * How many residents should be out near the player: the place's share of the cap, fewer at
 * night (`lampGlow` 0 by day to 1 at night), none in the rain, and none without a model.
 */
export function pedestrianTarget(
  kind: PlaceKind,
  quality: Quality,
  lampGlow: number,
  rain: number,
  models: number,
): number {
  if (models <= 0) return 0;
  const density = PEDESTRIAN_DENSITY[kind];
  if (density <= 0) return 0;
  const night = 1 - (1 - NIGHT_SHARE) * Math.min(1, Math.max(0, lampGlow));
  const dry = 1 - Math.min(1, Math.max(0, (rain - RAIN_FROM) / (RAINING_THRESHOLD - RAIN_FROM)));
  return Math.round(PEDESTRIAN_CAP[quality] * density * night * dry);
}

/** What a walker does about someone near: nothing, a glance, a step aside, or a startle. */
export type WalkerReaction = 'none' | 'glance' | 'stepAside' | 'startle';

/** A walker on the ground: heading 0 faces +Z. */
export interface Walker {
  readonly x: number;
  readonly z: number;
  readonly heading: number;
}

/** Someone near a walker: the player on foot, the player's vehicle, or a car. */
export interface Passer {
  readonly x: number;
  readonly z: number;
  /** Ground velocity, m/s. */
  readonly vx: number;
  readonly vz: number;
  readonly radius: number;
  /** True for a vehicle (the player's or a car), false for a person. */
  readonly vehicle: boolean;
}

/** A person this close (between the bodies) is glanced at, in meters. */
const GLANCE_METERS = 3;
/** A person heading this close to the walker's way makes it step aside, in meters. */
const STEP_ASIDE_METERS = 2.5;
/** Bodies this close count as run into, in meters. */
const BUMP_METERS = 0.15;
/** A vehicle this close and this fast startles a walker. */
const VEHICLE_STARTLE_METERS = 5;
const VEHICLE_STARTLE_SPEED = 2.5;
/** A person faster than this who runs into a walker startles it, m/s. */
const BUMP_STARTLE_SPEED = 1;
/** Seconds ahead a passer's way is looked at. */
const LOOK_AHEAD_SECONDS = 2;
/** Radius of a walker, in meters. */
const WALKER_RADIUS = 0.3;

/**
 * How a walker answers a passer: a startle when a vehicle comes close and fast or someone runs
 * into it, a step aside when someone's way passes through it within a few seconds, a glance at
 * a person standing or walking by, and nothing otherwise.
 */
export function walkerReaction(walker: Walker, passer: Passer): WalkerReaction {
  const dx = passer.x - walker.x;
  const dz = passer.z - walker.z;
  const gap = Math.hypot(dx, dz) - passer.radius - WALKER_RADIUS;
  const speed = Math.hypot(passer.vx, passer.vz);
  if (passer.vehicle && gap < VEHICLE_STARTLE_METERS && speed > VEHICLE_STARTLE_SPEED) {
    return 'startle';
  }
  if (gap < BUMP_METERS)
    return speed > BUMP_STARTLE_SPEED || passer.vehicle ? 'startle' : 'stepAside';
  // The passer's way over the next seconds: its nearest point to the walker.
  if (speed > 0.2) {
    const time = Math.min(
      LOOK_AHEAD_SECONDS,
      Math.max(0, -(dx * passer.vx + dz * passer.vz) / (speed * speed)),
    );
    const nearX = dx + passer.vx * time;
    const nearZ = dz + passer.vz * time;
    const miss = Math.hypot(nearX, nearZ) - passer.radius - WALKER_RADIUS;
    if (
      time > 0 &&
      miss < STEP_ASIDE_METERS * 0.4 &&
      gap < STEP_ASIDE_METERS + speed * LOOK_AHEAD_SECONDS
    ) {
      return 'stepAside';
    }
  }
  return !passer.vehicle && gap < GLANCE_METERS ? 'glance' : 'none';
}

/**
 * The side a walker steps to, out of the passer's way: +1 to its left, -1 to its right. It steps
 * away from the side the passer comes along; a passer straight ahead is passed on the right.
 */
export function stepAsideSide(walker: Walker, passer: Passer): 1 | -1 {
  // The walker's left: (cos h, -sin h).
  const left =
    (passer.x - walker.x) * Math.cos(walker.heading) -
    (passer.z - walker.z) * Math.sin(walker.heading);
  if (Math.abs(left) < 0.1) return -1;
  return left > 0 ? -1 : 1;
}
