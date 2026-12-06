import { SHORE_MARGIN_METERS, STEP_METERS } from '../locations/location-data.ts';
import { forwardOf } from '../world-layout.ts';

/**
 * Climbing out of the water at a dock, a quay wall, a ledge, or a steep bank (presentation only): which
 * edge in front of a swimmer can be climbed, and where the figure is during the climb. The
 * climb follows the `climb_out` clip of the player model (player-character.py, CLIMB and
 * CLIMB_PATH): its root rises from treading water to standing on the edge along keyed points,
 * authored for an edge `CLIMB_AUTHORED_RISE - SWIM_WATERLINE` above the water. The rig keeps the
 * clip's own root motion: a short lunge takes the swimmer to the edge, then the figure's origin
 * stands on the real edge, so the figure starts where it swam, its hands press on the real top
 * at any height up to `CLIMB_MAX_ABOVE_WATER`, and it ends where it stands. Pure.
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

/**
 * The highest edge a swimmer pulls itself onto, in meters above the water: a quarry ledge or a
 * bank top within an arm's reach over the head after a kick up (bug 58: the swimmer must always
 * get out). The cut ledges of Quarry Lake stand 1.25 to 1.34 m over its water.
 */
export const CLIMB_MAX_ABOVE_WATER = 1.35;
/** The figure stands up this far inside the edge, in meters. */
export const CLIMB_INSET_METERS = 0.35;
/**
 * The farthest the lip of an edge may be from the swimmer's middle, in meters: a swimmer held
 * off a steep bank by the slope under the water still reaches up and over its lip.
 */
export const CLIMB_REACH_METERS = 1.8;
/**
 * The steepness of the ground in front is measured over stretches this long, in meters: long
 * enough that a pebble or a kerb is no wall, short enough to find a steep band in a bank.
 */
export const SLOPE_WINDOW_METERS = 0.3;
/**
 * The share of the climb in which the swimmer lunges to the edge (a kick up and forward, the
 * hands onto the top): after it the clip's hands lie on the real edge whatever its height.
 */
export const CLIMB_GRAB_SHARE = 0.14;
/** The walk climbs slopes up to this steep (the character controller's limit, 50 degrees). */
export const WALK_MAX_SLOPE = Math.tan((50 * Math.PI) / 180);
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

/**
 * Where the figure's origin goes at `share` of the climb: the clip's end place. The clip keys
 * its hands on the edge relative to that place, so once the swimmer has lunged to the edge
 * (`CLIMB_GRAB_SHARE`) the origin is the standing place and the hands press on the real top,
 * whatever its height (bug 58: before, the origin slid up with the climb and the hands went
 * into the wall of an edge higher than authored). In the lunge the origin eases from where the
 * clip's first frame puts the root on the treading place (`CLIMB_AUTHORED_BACK` back and
 * `CLIMB_AUTHORED_RISE` under the clip's end) to the standing place.
 */
export function climbOrigin(climb: Climb, share: number): Point3 {
  const ahead = forwardOf(climb.heading);
  const start = {
    x: climb.from.x + ahead.x * CLIMB_AUTHORED_BACK,
    y: climb.from.y + CLIMB_AUTHORED_RISE,
    z: climb.from.z + ahead.z * CLIMB_AUTHORED_BACK,
  };
  const left = 1 - ease(share / CLIMB_GRAB_SHARE);
  return {
    x: climb.to.x + (start.x - climb.to.x) * left,
    y: climb.to.y + (start.y - climb.to.y) * left,
    z: climb.to.z + (start.z - climb.to.z) * left,
  };
}

/**
 * Where the body of the figure is at `share` of the climb: the origin plus the clip's own root
 * motion (back and down from its end place), so the camera follows the body as the clip lifts it.
 */
export function climbBody(climb: Climb, share: number): Point3 {
  const origin = climbOrigin(climb, share);
  const { forward, up } = climbRoot(share);
  const ahead = forwardOf(climb.heading);
  const back = CLIMB_AUTHORED_BACK - forward;
  return {
    x: origin.x - ahead.x * back,
    y: origin.y - (CLIMB_AUTHORED_RISE - up),
    z: origin.z - ahead.z * back,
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
  /**
   * The steepest rise of the ground between the swimmer and the lip, in meters up per meter
   * across, over stretches of `SLOPE_WINDOW_METERS`: it tells a bank the walk climbs from a wall
   * or a band of bank too steep for it. Undefined when the ground in front was not sampled.
   */
  readonly steepest: number | undefined;
  /** True when a standing player fits on the top. */
  readonly headroom: boolean;
}

/**
 * The steepest rise of a profile of the ground (heights at distances `along`, in order), in
 * meters up per meter across, over stretches of at least `SLOPE_WINDOW_METERS`; undefined with
 * fewer than two heights. A drop never counts: only the way up matters to the walk.
 */
export function steepestRise(
  profile: readonly { readonly along: number; readonly y: number }[],
): number | undefined {
  let steepest: number | undefined;
  for (let to = 1; to < profile.length; to += 1) {
    const end = profile[to];
    if (end === undefined) continue;
    // The nearest earlier height at least a window back (or the first one).
    let from = to - 1;
    while (from > 0 && end.along - (profile[from]?.along ?? 0) < SLOPE_WINDOW_METERS) from -= 1;
    const start = profile[from];
    if (start === undefined) continue;
    const across = Math.max(end.along - start.along, SLOPE_WINDOW_METERS);
    const rise = (end.y - start.y) / across;
    steepest = Math.max(steepest ?? 0, rise);
  }
  return steepest;
}

/**
 * True when the swimmer can climb onto the edge in front: a level, dry top within reach above
 * the water and higher than a step, room to stand there, and deep water, the edge itself, or a
 * slope too steep to walk right in front (a dock, a quay wall, a ledge, a steep bank). A bank
 * the walk climbs is no edge: the swimmer stands up on it and walks out.
 */
export function canClimb(facts: EdgeFacts): boolean {
  const { top, level, feet, near, steepest } = facts;
  if (top === undefined || !facts.headroom) return false;
  if (top.flatness < CLIMB_TOP_FLATNESS) return false;
  if (top.y < level + SHORE_MARGIN_METERS || top.y > level + CLIMB_MAX_ABOVE_WATER) return false;
  if (top.y - feet <= STEP_METERS) return false;
  // The edge itself right in front: a dock's deck, a quay wall's top.
  if (near !== undefined && near >= top.y - 0.08) return true;
  // Known ground between: climbed only where some band of it is steeper than the walk goes up
  // (bug 58: the average from the swimmer to the top hid a steep band low in a quarry bank).
  if (steepest !== undefined) return steepest > WALK_MAX_SLOPE;
  return near === undefined || near < level - EDGE_WATER_DEPTH;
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
