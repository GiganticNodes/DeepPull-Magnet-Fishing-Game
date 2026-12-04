import { bandOutline, convexHull2, type SolidGeometry } from '../collision/solid-shapes.ts';

/**
 * Where things stand on the models under them (presentation only, off chain): the height of the
 * surface under a person's feet on a building's slab or steps, and whether a body standing there
 * runs into the model. Pure geometry on the triangles of a model (`SolidGeometry`, as
 * `modelGeometry` reads a loaded model and `glbGeometry` reads a shipped file), placed in the
 * world by a pose. The town places its people with it, and the placement checks use it to keep
 * every person, prop, and structure out of the others.
 */

/** How a model stands in the world: its origin, its turn about +Y, and its uniform scale. */
export interface PlacementPose {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly yaw: number;
  readonly scale: number;
}

/** Triangles in world space: nine numbers per triangle (three corners of x, y, z). */
export type WorldTriangles = Float64Array;

/** The triangles of a model at a pose, in world space. */
export function placedTriangles(geometry: SolidGeometry, pose: PlacementPose): WorldTriangles {
  const { positions, indices } = geometry;
  const count = indices === undefined ? Math.floor(positions.length / 3) : indices.length;
  const out = new Float64Array(Math.floor(count / 3) * 9);
  const cos = Math.cos(pose.yaw);
  const sin = Math.sin(pose.yaw);
  for (let corner = 0; corner < out.length / 3; corner += 1) {
    const vertex = indices === undefined ? corner : (indices[corner] ?? 0);
    const x = (positions[vertex * 3] ?? 0) * pose.scale;
    const y = (positions[vertex * 3 + 1] ?? 0) * pose.scale;
    const z = (positions[vertex * 3 + 2] ?? 0) * pose.scale;
    out[corner * 3] = pose.x + x * cos + z * sin;
    out[corner * 3 + 1] = pose.y + y;
    out[corner * 3 + 2] = pose.z - x * sin + z * cos;
  }
  return out;
}

/** Joins the triangles of several placed models. */
export function joinTriangles(parts: readonly WorldTriangles[]): WorldTriangles {
  const out = new Float64Array(parts.reduce((sum, part) => sum + part.length, 0));
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}

/** The heights where the vertical line through `(x, z)` crosses the triangles. */
export function surfacesAt(triangles: WorldTriangles, x: number, z: number): number[] {
  const heights: number[] = [];
  for (let at = 0; at + 8 < triangles.length; at += 9) {
    const ax = triangles[at] ?? 0;
    const az = triangles[at + 2] ?? 0;
    const bx = triangles[at + 3] ?? 0;
    const bz = triangles[at + 5] ?? 0;
    const cx = triangles[at + 6] ?? 0;
    const cz = triangles[at + 8] ?? 0;
    if (x < Math.min(ax, bx, cx) || x > Math.max(ax, bx, cx)) continue;
    if (z < Math.min(az, bz, cz) || z > Math.max(az, bz, cz)) continue;
    const denominator = (bz - cz) * (ax - cx) + (cx - bx) * (az - cz);
    // A wall seen from above has no area: it is no surface to stand on.
    if (Math.abs(denominator) < 1e-12) continue;
    const u = ((bz - cz) * (x - cx) + (cx - bx) * (z - cz)) / denominator;
    const v = ((cz - az) * (x - cx) + (ax - cx) * (z - cz)) / denominator;
    const w = 1 - u - v;
    if (u < -1e-9 || v < -1e-9 || w < -1e-9) continue;
    heights.push(
      u * (triangles[at + 1] ?? 0) + v * (triangles[at + 4] ?? 0) + w * (triangles[at + 7] ?? 0),
    );
  }
  return heights;
}

/** A footprint on the ground: a disc around a point. */
export interface Footprint {
  readonly x: number;
  readonly z: number;
  readonly radius: number;
}

/** The points of a footprint that are probed: its center and two rings of eight. */
export function footprintSamples(footprint: Footprint): { x: number; z: number }[] {
  const samples = [{ x: footprint.x, z: footprint.z }];
  for (const share of [0.5, 1]) {
    for (let k = 0; k < 8; k += 1) {
      const angle = (k / 8) * Math.PI * 2;
      samples.push({
        x: footprint.x + Math.cos(angle) * footprint.radius * share,
        z: footprint.z + Math.sin(angle) * footprint.radius * share,
      });
    }
  }
  return samples;
}

/**
 * The surface under one point that a foot rests on: the highest one from `ground` up to `reach`
 * above it, so a slab or a step counts and a canopy or a roof overhead does not. `ground` where
 * no model surface lies in that range.
 */
export function surfaceUnder(
  triangles: WorldTriangles,
  x: number,
  z: number,
  ground: number,
  reach: number,
): number {
  let top = ground;
  for (const height of surfacesAt(triangles, x, z)) {
    if (height > top && height <= ground + reach) top = height;
  }
  return top;
}

/** The surface heights under a footprint: the lowest and the highest of its samples. */
export function footingRange(
  triangles: WorldTriangles,
  footprint: Footprint,
  ground: number,
  reach: number,
): { readonly low: number; readonly high: number } {
  let low = Infinity;
  let high = -Infinity;
  for (const sample of footprintSamples(footprint)) {
    const height = surfaceUnder(triangles, sample.x, sample.z, ground, reach);
    low = Math.min(low, height);
    high = Math.max(high, height);
  }
  return { low, high };
}

/**
 * The height a person or a prop stands at on a footprint: the highest surface under it, so no
 * part of the soles sinks in. Steps under one footprint show as `footingRange` spreading.
 */
export function standHeight(
  triangles: WorldTriangles,
  footprint: Footprint,
  ground: number,
  reach: number,
): number {
  return footingRange(triangles, footprint, ground, reach).high;
}

/** An upright cylinder: the room a person or a post takes. */
export interface Body extends Footprint {
  readonly bottom: number;
  readonly top: number;
}

/** The part of a triangle between two heights, as a polygon of x, z points. */
function sliceBetween(
  corners: readonly (readonly [number, number, number])[],
  bottom: number,
  top: number,
): (readonly [number, number])[] {
  const clip = (
    points: readonly (readonly [number, number, number])[],
    keep: (y: number) => boolean,
    level: number,
  ) => {
    const out: (readonly [number, number, number])[] = [];
    for (let index = 0; index < points.length; index += 1) {
      const a = points[index];
      const b = points[(index + 1) % points.length];
      if (a === undefined || b === undefined) continue;
      const inA = keep(a[1]);
      const inB = keep(b[1]);
      if (inA) out.push(a);
      if (inA !== inB) {
        const t = (level - a[1]) / (b[1] - a[1]);
        out.push([a[0] + (b[0] - a[0]) * t, level, a[2] + (b[2] - a[2]) * t]);
      }
    }
    return out;
  };
  const above = clip(corners, (y) => y >= bottom, bottom);
  const between = clip(above, (y) => y <= top, top);
  return between.map(([x, , z]) => [x, z] as const);
}

/** The distance on the ground from a point to a convex polygon, 0 inside it. */
function distanceToPolygon(points: readonly (readonly [number, number])[], x: number, z: number) {
  if (points.length === 0) return Infinity;
  if (points.length >= 3) {
    let sign = 0;
    let inside = true;
    for (let index = 0; index < points.length; index += 1) {
      const a = points[index];
      const b = points[(index + 1) % points.length];
      if (a === undefined || b === undefined) continue;
      const cross = (b[0] - a[0]) * (z - a[1]) - (b[1] - a[1]) * (x - a[0]);
      if (Math.abs(cross) < 1e-12) continue;
      if (sign === 0) sign = Math.sign(cross);
      else if (Math.sign(cross) !== sign) {
        inside = false;
        break;
      }
    }
    if (inside && sign !== 0) return 0;
  }
  let best = Infinity;
  for (let index = 0; index < points.length; index += 1) {
    const a = points[index];
    const b = points[(index + 1) % points.length];
    if (a === undefined || b === undefined) continue;
    const dx = b[0] - a[0];
    const dz = b[1] - a[1];
    const length = dx * dx + dz * dz;
    const t =
      length === 0 ? 0 : Math.max(0, Math.min(1, ((x - a[0]) * dx + (z - a[1]) * dz) / length));
    best = Math.min(best, Math.hypot(a[0] + dx * t - x, a[1] + dz * t - z));
  }
  return best;
}

/**
 * How many triangles reach into a body: a person or a post standing there would show through
 * them. 0 when the body stands clear.
 */
export function intrusions(triangles: WorldTriangles, body: Body): number {
  let count = 0;
  for (let at = 0; at + 8 < triangles.length; at += 9) {
    const ax = triangles[at] ?? 0;
    const ay = triangles[at + 1] ?? 0;
    const az = triangles[at + 2] ?? 0;
    const bx = triangles[at + 3] ?? 0;
    const by = triangles[at + 4] ?? 0;
    const bz = triangles[at + 5] ?? 0;
    const cx = triangles[at + 6] ?? 0;
    const cy = triangles[at + 7] ?? 0;
    const cz = triangles[at + 8] ?? 0;
    // Most triangles lie far from the body: their bounds alone rule them out.
    if (Math.max(ay, by, cy) < body.bottom || Math.min(ay, by, cy) > body.top) continue;
    if (Math.min(ax, bx, cx) > body.x + body.radius) continue;
    if (Math.max(ax, bx, cx) < body.x - body.radius) continue;
    if (Math.min(az, bz, cz) > body.z + body.radius) continue;
    if (Math.max(az, bz, cz) < body.z - body.radius) continue;
    const corners = [
      [ax, ay, az],
      [bx, by, bz],
      [cx, cy, cz],
    ] as const;
    const slice = sliceBetween(corners, body.bottom, body.top);
    if (distanceToPolygon(slice, body.x, body.z) < body.radius) count += 1;
  }
  return count;
}

/** A point on the ground. */
export interface GroundSpot {
  readonly x: number;
  readonly z: number;
}

/**
 * The convex outline on the ground of what a model occupies between two heights above its
 * base, placed at a pose: where nothing else may stand.
 */
export function placedOutline(
  geometry: SolidGeometry,
  pose: PlacementPose,
  low: number,
  high: number,
): GroundSpot[] {
  const hull = convexHull2(bandOutline(geometry, low, high));
  const cos = Math.cos(pose.yaw);
  const sin = Math.sin(pose.yaw);
  return hull.map((point) => ({
    x: pose.x + (point.x * cos + point.z * sin) * pose.scale,
    z: pose.z + (-point.x * sin + point.z * cos) * pose.scale,
  }));
}

/** How far two convex outlines lie apart; 0 when they touch or overlap (separating axes). */
export function outlineGap(a: readonly GroundSpot[], b: readonly GroundSpot[]): number {
  let gap = 0;
  for (const polygon of [a, b]) {
    for (let index = 0; index < polygon.length; index += 1) {
      const p = polygon[index];
      const q = polygon[(index + 1) % polygon.length];
      if (p === undefined || q === undefined) continue;
      const length = Math.hypot(q.x - p.x, q.z - p.z);
      if (length === 0) continue;
      // A normal of the edge; either sign works for an interval test.
      const nx = (q.z - p.z) / length;
      const nz = -(q.x - p.x) / length;
      const project = (points: readonly GroundSpot[]) => {
        let min = Infinity;
        let max = -Infinity;
        for (const point of points) {
          const value = point.x * nx + point.z * nz;
          min = Math.min(min, value);
          max = Math.max(max, value);
        }
        return { min, max };
      };
      const first = project(a);
      const second = project(b);
      gap = Math.max(gap, second.min - first.max, first.min - second.max);
    }
  }
  return gap;
}
