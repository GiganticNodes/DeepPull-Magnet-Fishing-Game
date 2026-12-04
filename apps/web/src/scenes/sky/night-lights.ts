import { LAMP_POSES } from '../town/town-layout.ts';
import { LAMP_HEAD } from '../world/prop-geometries.ts';
import { lampPosts } from '../../systems/terrain/furniture.ts';
import { forwardOf } from '../../systems/world-layout.ts';

/**
 * Where the street lamps' light comes from, and which of them light the ground near the camera
 * (ADR 0003: emissive lamps, plus at most a few real lights near the camera). Pure.
 */

/** Where the glass of a Town lamp hangs over its base: under the cap at the end of the arm. */
const TOWN_LAMP_HEAD = { up: 3.9, along: 1 } as const;

/** The light sources of every lamp of the region, as x, y, z triples, made once. */
let heads: Float32Array | undefined;

/** Every lamp head of Town and the roads, as x, y, z triples. */
export function lampHeads(): Float32Array {
  if (heads !== undefined) return heads;
  const road = lampPosts();
  const out = new Float32Array((road.length + LAMP_POSES.length) * 3);
  let index = 0;
  const put = (x: number, y: number, z: number): void => {
    out[index] = x;
    out[index + 1] = y;
    out[index + 2] = z;
    index += 3;
  };
  for (const lamp of road) {
    const forward = forwardOf(lamp.heading);
    put(
      lamp.x + forward.x * LAMP_HEAD[2],
      lamp.y + LAMP_HEAD[1],
      lamp.z + forward.z * LAMP_HEAD[2],
    );
  }
  for (const pose of LAMP_POSES) {
    const forward = forwardOf(pose.heading);
    put(
      pose.x + forward.x * TOWN_LAMP_HEAD.along,
      TOWN_LAMP_HEAD.up,
      pose.z + forward.z * TOWN_LAMP_HEAD.along,
    );
  }
  heads = out;
  return out;
}

/**
 * Writes the indices of the `count` lamp heads nearest to `(x, z)` within `reach` meters into
 * `out`, nearest first, and returns how many there are. No allocation: `distances` is scratch
 * of at least `count` entries.
 */
export function nearestLamps(
  points: Float32Array,
  x: number,
  z: number,
  reach: number,
  out: Int32Array,
  distances: Float32Array,
  count: number = out.length,
): number {
  let found = 0;
  const reachSquared = reach * reach;
  for (let lamp = 0; lamp * 3 < points.length; lamp += 1) {
    const dx = (points[lamp * 3] ?? 0) - x;
    const dz = (points[lamp * 3 + 2] ?? 0) - z;
    const d = dx * dx + dz * dz;
    if (d > reachSquared) continue;
    // Insertion into the sorted list of the nearest so far.
    let at = Math.min(found, count);
    while (at > 0 && (distances[at - 1] ?? Infinity) > d) {
      if (at < count) {
        distances[at] = distances[at - 1] ?? Infinity;
        out[at] = out[at - 1] ?? -1;
      }
      at -= 1;
    }
    if (at < count) {
      distances[at] = d;
      out[at] = lamp;
      if (found < count) found += 1;
    }
  }
  return found;
}

/** A glow in steps of 1/32, so the lamp materials change only now and then. */
export function steppedGlow(glow: number): number {
  return Math.round(Math.min(1, Math.max(0, glow)) * 32) / 32;
}
