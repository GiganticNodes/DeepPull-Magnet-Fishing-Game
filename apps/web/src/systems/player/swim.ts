import { SHORE_MARGIN_METERS, STEP_METERS } from '../locations/location-data.ts';
import { forwardOf } from '../world-layout.ts';

/**
 * Climbing out of the water at a dock, a quay wall, or a steep edge (presentation only): which
 * edge in front of a swimmer can be climbed, and where the figure is during the climb. The
 * climb follows the `climb_out` clip of the player model (player-character.py, CLIMB and
 * CLIMB_PATH): its root rises from treading water to standing on the edge along keyed points,
 * authored for an edge `CLIMB_AUTHORED_RISE - SWIM_WATERLINE` above the water. The rig keeps the
 * clip's own root motion and moves the figure's origin by the difference to the real edge, so
 * the figure starts where it swam and ends where it stands. Pure.
 */

/** The climb_out clip: 72 frames at 30 frames a second. */
export const CLIMB_SECONDS = 72 / 30;
/** How far up and forward the clip's root travels (player-character.py CLIMB). */
export const CLIMB_AUTHORED_RISE = 1.85;
export const CLIMB_AUTHORED_BACK = 0.5;
/**
 * The clip's root path (player-character.py CLIMB_PATH): the share of the clip, then meters
 * forward and up from the treading place. Eased (cosine) between keys, as the script keys it.
 */
export const CLIMB_ROOT_KEYS: readonly (readonly [t: number, forward: number, up: number])[] = [
  [0, 0, 0],
  [0.12, 0.03, 0.2],
  [0.4, 0.16, 1.13],
  [0.58, 0.32, 1.38],
  [0.8, 0.46, 1.8],
  [1, 0.5, 1.85],
];

/** The highest edge a swimmer pulls itself onto, in meters above the water. */
export const CLIMB_MAX_ABOVE_WATER = 1;
/** The figure stands up this far inside the edge, in meters. */
export const CLIMB_INSET_METERS = 0.35;
/** Pushing toward a climbable edge this long climbs out on its own, in seconds. */
export const CLIMB_PUSH_SECONDS = 0.25;
/** Ground at least this level (the cosine of 40 degrees) is a top to stand on. */
export const CLIMB_TOP_FLATNESS = Math.cos((40 * Math.PI) / 180);
/** In front of an edge the water is at least this deep: a wall or a dock, not a bank. */
export const EDGE_WATER_DEPTH = 0.6;

function ease(share: number): number {
  const s = Math.min(1, Math.max(0, share));
  return 0.5 - 0.5 * Math.cos(Math.PI * s);
}

/** The clip's root at `share` (0 to 1) of the climb: meters forward and up from the treading place. */
export function climbRoot(share: number): { readonly forward: number; readonly up: number } {
  const t = Math.min(1, Math.max(0, share));
  for (let index = 1; index < CLIMB_ROOT_KEYS.length; index += 1) {
    const a = CLIMB_ROOT_KEYS[index - 1];
    const b = CLIMB_ROOT_KEYS[index];
    if (a === undefined || b === undefined || t > b[0]) continue;
    const k = ease((t - a[0]) / Math.max(1e-9, b[0] - a[0]));
    return { forward: a[1] + (b[1] - a[1]) * k, up: a[2] + (b[2] - a[2]) * k };
  }
  const last = CLIMB_ROOT_KEYS.at(-1) ?? [1, CLIMB_AUTHORED_BACK, CLIMB_AUTHORED_RISE];
  return { forward: last[1], up: last[2] };
}

export interface Point3 {
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

/** A climb under way: from the treading place to the standing place, facing `heading`. */
export interface Climb {
  readonly from: Point3;
  readonly to: Point3;
  readonly heading: number;
}

/** Where the body of the figure is at `share` of the climb: its root, as the clip moves it. */
export function climbBody(climb: Climb, share: number): Point3 {
  const { forward, up } = climbRoot(share);
  const forwardShare = forward / CLIMB_AUTHORED_BACK;
  const upShare = up / CLIMB_AUTHORED_RISE;
  return {
    x: climb.from.x + (climb.to.x - climb.from.x) * forwardShare,
    y: climb.from.y + (climb.to.y - climb.from.y) * upShare,
    z: climb.from.z + (climb.to.z - climb.from.z) * forwardShare,
  };
}

/**
 * Where the figure's origin goes at `share` of the climb: the body's place minus the root motion
 * the clip itself plays (`CLIMB_AUTHORED_BACK` behind and `CLIMB_AUTHORED_RISE` under its end
 * at the start), so clip and origin together put the body at `climbBody`. At the end both meet
 * at the standing place.
 */
export function climbOrigin(climb: Climb, share: number): Point3 {
  const body = climbBody(climb, share);
  const { forward, up } = climbRoot(share);
  const ahead = forwardOf(climb.heading);
  const back = CLIMB_AUTHORED_BACK - forward;
  return {
    x: body.x + ahead.x * back,
    y: body.y + (CLIMB_AUTHORED_RISE - up),
    z: body.z + ahead.z * back,
  };
}

/** What the physics world says about the edge in front of a swimmer. */
export interface EdgeFacts {
  /** The water surface. */
  readonly level: number;
  /** The swimmer's feet (the figure's root). */
  readonly feet: number;
  /** The top of the edge: its height and how level it is (the up part of its normal). */
  readonly top: { readonly y: number; readonly flatness: number } | undefined;
  /** The ground just in front of the swimmer, between it and the edge; undefined over nothing. */
  readonly near: number | undefined;
  /** True when a standing player fits on the top. */
  readonly headroom: boolean;
}

/**
 * True when the swimmer can climb onto the edge in front: a level, dry top within reach above
 * the water and higher than a step, room to stand there, and deep water or the edge itself
 * right in front (a dock, a quay wall, a ledge). A bank that rises out of the water is no edge:
 * the swimmer stands up on it and walks out.
 */
export function canClimb(facts: EdgeFacts): boolean {
  const { top, level, feet, near } = facts;
  if (top === undefined || !facts.headroom) return false;
  if (top.flatness < CLIMB_TOP_FLATNESS) return false;
  if (top.y < level + SHORE_MARGIN_METERS || top.y > level + CLIMB_MAX_ABOVE_WATER) return false;
  if (top.y - feet <= STEP_METERS) return false;
  const deepBefore = near === undefined || near < level - EDGE_WATER_DEPTH;
  const edgeBefore = near !== undefined && near >= top.y - 0.08;
  return deepBefore || edgeBefore;
}

/**
 * The push toward a climbable edge after `dt` seconds: it grows while the input points at the
 * edge (within about 50 degrees) and drops to 0 otherwise. Climbing starts at
 * `CLIMB_PUSH_SECONDS`.
 */
export function nextClimbPush(
  push: number,
  inputHeading: number | undefined,
  edgeHeading: number,
  dt: number,
): number {
  if (inputHeading === undefined) return 0;
  const gap = Math.abs(
    Math.atan2(Math.sin(inputHeading - edgeHeading), Math.cos(inputHeading - edgeHeading)),
  );
  return gap < (50 * Math.PI) / 180 ? push + Math.max(0, dt) : 0;
}
