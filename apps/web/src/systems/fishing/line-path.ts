/**
 * The path of the magnet and the shape of its rope (presentation only, never game state). Pure
 * math on plain numbers, so the rig in the world draws it without allocating and the tests can
 * check it: the drag along the bottom toward the shore and the rope between the hand and the
 * magnet in the hand. The throw, the flight, and the sink are in `throw-motion.ts`, the thrown
 * rope's physics in `rope-chain.ts`.
 */

/** A point in the world, written in place. */
export interface Point3 {
  x: number;
  y: number;
  z: number;
}

/** The lakebed under a cast lies this far below the water surface, in meters. */
export const BED_DEPTH = 2.2;
/** How far the magnet hangs below the hand on its short drop of rope, in meters. */
export const HANG_METERS = 0.42;
/** The drag along the bottom covers this share of the way back toward the shore. */
export const DRAG_SHARE = 0.55;
/** Seconds over which the drag eases toward its end: it never quite stops before the result. */
export const DRAG_SECONDS = 7;

/** Writes `a + (b - a) * t` into `out`. */
export function mix(out: Point3, a: Point3, b: Point3, t: number): Point3 {
  out.x = a.x + (b.x - a.x) * t;
  out.y = a.y + (b.y - a.y) * t;
  out.z = a.z + (b.z - a.z) * t;
  return out;
}

/** A smooth ease from 0 to 1. */
export function ease(t: number): number {
  const k = Math.min(1, Math.max(0, t));
  return k * k * (3 - 2 * k);
}

/**
 * The magnet dragged along the bottom toward the shore point `shore` (where the line leaves the
 * water), `seconds` into the drag: fast at first, then slower, never past `DRAG_SHARE` of the
 * way. The bed (`depth` under the surface where the magnet landed) rises a little toward the
 * shore.
 */
export function dragPoint(
  out: Point3,
  landing: Point3,
  shore: Point3,
  waterLevel: number,
  seconds: number,
  depth = BED_DEPTH,
): Point3 {
  const share = DRAG_SHARE * (1 - Math.exp(-Math.max(0, seconds) / DRAG_SECONDS));
  out.x = landing.x + (shore.x - landing.x) * share;
  out.z = landing.z + (shore.z - landing.z) * share;
  out.y = waterLevel - depth * (1 - 0.35 * (share / DRAG_SHARE));
  return out;
}

/**
 * The rope between two points with `segments + 1` points written into `out` (x, y, z each): a
 * parabola that sags below the straight line by `slack` (0 taut, 1 loose) times a share of its
 * length. Returns the number of points written.
 */
export function ropePoints(
  from: Point3,
  to: Point3,
  slack: number,
  out: Float32Array,
  segments: number,
): number {
  const count = Math.min(segments + 1, Math.floor(out.length / 3));
  if (count < 2) return 0;
  const length = Math.hypot(to.x - from.x, to.y - from.y, to.z - from.z);
  const sag = Math.min(1, Math.max(0, slack)) * 0.16 * length;
  for (let index = 0; index < count; index += 1) {
    const t = index / (count - 1);
    out[index * 3] = from.x + (to.x - from.x) * t;
    out[index * 3 + 1] = from.y + (to.y - from.y) * t - sag * 4 * t * (1 - t);
    out[index * 3 + 2] = from.z + (to.z - from.z) * t;
  }
  return count;
}
