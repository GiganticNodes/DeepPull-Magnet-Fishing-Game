import type { QualityPreset } from '../quality.ts';

/**
 * Which picture of a tree the world draws, per tree, with hysteresis and a short dissolve
 * (ADR 0003 frame budget, bug 52). Every tree of the region (the scatter, the roadside lots'
 * garden trees, the lake locations' trees) is one of two tiers:
 *
 * - `MODEL`: the asset's finest level, to three quarters of the first LOD distance of the preset
 *   (at most 40 m);
 * - `PICTURE`: its impostor, baked from that same finest level (`scenes/world/impostor/`).
 *
 * The tree assets' coarser level is not drawn: it is a card level (`install_card_lods` of the
 * vegetation kit keeps one spray card in three and grows each 1.6 times), so its crown has
 * other, larger cards than the finest level and the picture, and a tree walking through it
 * changed its look twice on the way in.
 *
 * A tree changes tier only when its distance from the camera passes the bound of the tier it
 * shows now: it leaves the model for its picture at 75 % of the first LOD distance but comes
 * back only at 55 % of it. A camera that swings around the player while turning, or a player who steps
 * back and forth, therefore never makes a tree flip. When it does change, the old and the new
 * picture dissolve into each other through complementary screen doors over `TREE_FADE_SECONDS`,
 * the same pixels never drawn by both or by neither, so nothing pops.
 *
 * Before (bug 52) the near levels and the impostors crossfaded over a 12.5 m distance band on
 * medium, so every tree in that ring stood as a stippled mix of two different pictures that
 * crawled with every move and turn of the camera; the finest and the card level swapped at once,
 * without hysteresis, whenever the bands were refilled; and the lots' and the locations' trees
 * of the same species switched their own levels at other distances and never became pictures.
 * Pure: `scenes/world/tree-layer.ts` draws the tiers.
 */

export const MODEL = 0;
export const PICTURE = 1;
export type TreeTier = typeof MODEL | typeof PICTURE;

/** No state yet: the tree stands outside the managed radius, or was never seen. */
export const UNSET = -1;
/** No dissolve under way. */
export const NONE = -1;

/**
 * A tree goes back to its picture beyond this share of the first LOD distance (low 22.5 m,
 * medium 37.5 m), and never farther than `NEAR_OUT_MAX_METERS` (high 40 m): the finest level of
 * the trees costs about four times the card level, and this keeps the region's triangles of a
 * frame under the scatter's share of the budget (`scatter-bands.test.ts`), on high no higher than
 * the card level to 80 m did. The picture, baked from that level, holds up from there.
 */
export const NEAR_OUT_SHARE = 0.75;
export const NEAR_OUT_MAX_METERS = 40;
/** ...and leaves it for the model only nearer than this share (medium 27.5 m)... */
export const NEAR_IN_SHARE = 0.55;
/**
 * ...and at least this many meters nearer: more than an orbit camera swings a tree's distance
 * while turning around the player.
 */
export const NEAR_BAND_MIN_METERS = 6;
/** The dissolve from one picture of a tree to the next, in seconds. */
export const TREE_FADE_SECONDS = 0.5;
/**
 * Trees keep a state of their own within this many meters past the model's reach; farther out
 * every tree is its picture, drawn by its distance alone. The room lets a tree finish its
 * dissolve while the camera drives away at the top speed of the car (30 m/s).
 */
export const MANAGED_EXTRA_METERS = 20;

export interface TreeTierBounds {
  /** Picture to model nearer than this. */
  readonly nearIn: number;
  /** Model to picture farther than this. */
  readonly nearOut: number;
  /** Trees keep their own state within this distance; beyond it they are pictures. */
  readonly managed: number;
  readonly fadeSeconds: number;
}

/** The bounds of a preset. */
export function treeTierBounds(preset: QualityPreset): TreeTierBounds {
  const [first] = preset.lodDistances;
  const nearOut = Math.min(first * NEAR_OUT_SHARE, NEAR_OUT_MAX_METERS);
  return {
    nearIn: Math.min(first * NEAR_IN_SHARE, nearOut - NEAR_BAND_MIN_METERS),
    nearOut,
    managed: nearOut + MANAGED_EXTRA_METERS,
    fadeSeconds: TREE_FADE_SECONDS,
  };
}

/** The tier a tree first seen at `distance` shows: no hysteresis to keep yet. */
export function initialTier(distance: number, bounds: TreeTierBounds): TreeTier {
  return distance < bounds.nearIn ? MODEL : PICTURE;
}

/** The tier a tree showing `current` moves to at `distance`, with hysteresis. */
export function settledTier(current: TreeTier, distance: number, bounds: TreeTierBounds): TreeTier {
  if (current === PICTURE) return distance < bounds.nearIn ? MODEL : PICTURE;
  return distance > bounds.nearOut ? PICTURE : MODEL;
}

/** How far a dissolve started at `start` has come at `now`: 0 to 1. */
export function fadeProgress(now: number, start: number, seconds: number): number {
  if (seconds <= 0) return 1;
  return Math.min(1, Math.max(0, (now - start) / seconds));
}

/**
 * The tiers of the trees of one array of placements (`SCATTER_STRIDE` numbers per tree): the tier
 * each shows, the tier it dissolves from (`NONE` when steady), and when that began. Start times
 * are stored as 32 bit floats, the precision the graphics card reads them at.
 */
export class TreeStates {
  readonly tier: Int8Array;
  readonly from: Int8Array;
  readonly start: Float32Array;

  constructor(count: number) {
    this.tier = new Int8Array(count).fill(UNSET);
    this.from = new Int8Array(count).fill(NONE);
    this.start = new Float32Array(count);
  }

  get size(): number {
    return this.tier.length;
  }

  /** Forgets a tree that left the managed radius. Returns true when it had a state. */
  reset(index: number): boolean {
    if (this.tier[index] === UNSET) return false;
    this.tier[index] = UNSET;
    this.from[index] = NONE;
    return true;
  }

  /**
   * Moves a tree `distance` meters from the camera on at time `now`. With `instant` (a jump of
   * the camera, the first frame) it takes its tier at once. Returns true when what it draws
   * changed: a new tier, a dissolve begun, ended, or turned around.
   */
  step(
    index: number,
    distance: number,
    now: number,
    bounds: TreeTierBounds,
    instant: boolean,
  ): boolean {
    const current = this.tier[index] ?? UNSET;
    if (current === UNSET || instant) {
      const tier =
        current === UNSET
          ? initialTier(distance, bounds)
          : settledTier(current as TreeTier, distance, bounds);
      const changed = current !== tier || this.from[index] !== NONE;
      this.tier[index] = tier;
      this.from[index] = NONE;
      return changed;
    }
    let changed = false;
    const from = this.from[index] ?? NONE;
    const start = this.start[index] ?? 0;
    if (from !== NONE && fadeProgress(now, start, bounds.fadeSeconds) >= 1) {
      this.from[index] = NONE;
      changed = true;
    }
    const next = settledTier(current as TreeTier, distance, bounds);
    if (next === current) return changed;
    if (this.from[index] === next) {
      // Turned around mid-dissolve: the way back starts where the way there stands, so each
      // picture keeps the share of the screen door it had.
      const done = fadeProgress(now, start, bounds.fadeSeconds);
      this.start[index] = now - (1 - done) * bounds.fadeSeconds;
    } else {
      this.start[index] = now;
    }
    this.from[index] = current;
    this.tier[index] = next;
    return true;
  }
}

/** How a copy of a tree draws in a batch: all of it, or its side of a dissolve. */
export const DOOR_STEADY = 0;
export const DOOR_IN = 1;
export const DOOR_OUT = -1;
export type DoorMode = typeof DOOR_STEADY | typeof DOOR_IN | typeof DOOR_OUT;

/**
 * The screen door of one side of a dissolve, as the shaders test it
 * (`scenes/world/tree-door.ts`, the timed impostor in `impostor-material.ts`): with noise `noise`
 * (0 to 1 per pixel) and progress `progress`, the incoming picture draws the pixels below the
 * progress and the outgoing one the others.
 */
export function doorDraws(mode: DoorMode, noise: number, progress: number): boolean {
  if (mode === DOOR_IN) return noise < progress;
  if (mode === DOOR_OUT) return noise >= progress;
  return true;
}

/** What one tree draws now: its tier, and the tier it dissolves from with the start. */
export interface TreeDraw {
  readonly tier: TreeTier;
  readonly from: TreeTier | undefined;
  readonly start: number;
}

/** The draws of a tree's state, for the batches: the incoming side first. */
export function drawsOf(states: TreeStates, index: number): TreeDraw | undefined {
  const tier = states.tier[index] ?? UNSET;
  if (tier === UNSET) return undefined;
  const from = states.from[index] ?? NONE;
  return {
    tier: tier as TreeTier,
    from: from === NONE ? undefined : (from as TreeTier),
    start: states.start[index] ?? 0,
  };
}
