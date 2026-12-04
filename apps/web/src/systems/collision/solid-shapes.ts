/**
 * The solid part of a model, measured from its own triangles (off chain, presentation only).
 * A model is drawn whole, but only some of it should stop the player and the vehicle: a tree
 * by its trunk, not its canopy; a building by the walls the player walks into, not its eaves; a
 * rock by its body. Each rule of `solid-rules.ts` says how a model's triangles become one simple
 * shape in the model's own frame (meters, +Y up, the base at y 0), and `solid-placement.ts`
 * puts that shape in the world for each copy. Pure and deterministic: the scene layer reads the
 * positions and indices of a mesh and hands them in.
 */

/** Triangles of a model in its own frame: x, y, z per vertex, three indices per triangle. */
export interface SolidGeometry {
  readonly positions: ArrayLike<number>;
  /** Undefined for a triangle list without indices (three vertices per triangle). */
  readonly indices?: ArrayLike<number> | undefined;
}

/** A point on the ground plane: x and z. */
export interface GroundPoint {
  readonly x: number;
  readonly z: number;
}

/** A vertical cylinder: a trunk, a post. */
export interface CylinderShape {
  readonly kind: 'cylinder';
  readonly x: number;
  readonly z: number;
  readonly radius: number;
  readonly bottom: number;
  readonly top: number;
}

/** A box aligned with the model's axes: a bench, a sign, a fence panel, a pump. */
export interface BoxShape {
  readonly kind: 'box';
  readonly minX: number;
  readonly maxX: number;
  readonly minZ: number;
  readonly maxZ: number;
  readonly bottom: number;
  readonly top: number;
}

/**
 * A convex body given by points: a rock's hull, or a building's walls as a convex outline
 * standing from `bottom` to `top` (each outline point appears at both heights).
 */
export interface HullShape {
  readonly kind: 'hull';
  /** x, y, z per point. */
  readonly points: Float32Array;
  readonly bottom: number;
  readonly top: number;
}

export type SolidShape = CylinderShape | BoxShape | HullShape;

/** The vertical extent of a model: its lowest and highest vertex. */
export function heightRange(geometry: SolidGeometry): {
  readonly bottom: number;
  readonly top: number;
} {
  const { positions } = geometry;
  let bottom = Infinity;
  let top = -Infinity;
  for (let at = 1; at < positions.length; at += 3) {
    const y = positions[at] ?? 0;
    if (y < bottom) bottom = y;
    if (y > top) top = y;
  }
  return bottom > top ? { bottom: 0, top: 0 } : { bottom, top };
}

// Scratch polygons of the clipping: a triangle clipped by two planes has at most five corners.
const CLIP_A: number[] = [];
const CLIP_B: number[] = [];

/** Keeps the part of a polygon (x, y, z triples) on one side of a horizontal plane. */
function clipBelowOrAbove(input: number[], output: number[], level: number, keepAbove: boolean) {
  output.length = 0;
  const count = input.length / 3;
  for (let index = 0; index < count; index += 1) {
    const next = (index + 1) % count;
    const ax = input[index * 3] ?? 0;
    const ay = input[index * 3 + 1] ?? 0;
    const az = input[index * 3 + 2] ?? 0;
    const bx = input[next * 3] ?? 0;
    const by = input[next * 3 + 1] ?? 0;
    const bz = input[next * 3 + 2] ?? 0;
    const aIn = keepAbove ? ay >= level : ay <= level;
    const bIn = keepAbove ? by >= level : by <= level;
    if (aIn) output.push(ax, ay, az);
    if (aIn !== bIn) {
      const t = (level - ay) / (by - ay);
      output.push(ax + (bx - ax) * t, level, az + (bz - az) * t);
    }
  }
}

/**
 * The ground points of every triangle's part between two heights: the outline of the model as
 * it stands in that band, even where a wall has no vertex inside the band. Appends x, z pairs to
 * `out` and returns it.
 */
export function bandOutline(
  geometry: SolidGeometry,
  low: number,
  high: number,
  out: number[] = [],
): number[] {
  const { positions, indices } = geometry;
  const vertexCount = Math.floor(positions.length / 3);
  const triangleCount = Math.floor((indices === undefined ? vertexCount : indices.length) / 3);
  for (let triangle = 0; triangle < triangleCount; triangle += 1) {
    CLIP_A.length = 0;
    let lowest = Infinity;
    let highest = -Infinity;
    for (let corner = 0; corner < 3; corner += 1) {
      const slot = triangle * 3 + corner;
      const vertex = indices === undefined ? slot : (indices[slot] ?? 0);
      const y = positions[vertex * 3 + 1] ?? 0;
      lowest = Math.min(lowest, y);
      highest = Math.max(highest, y);
      CLIP_A.push(positions[vertex * 3] ?? 0, y, positions[vertex * 3 + 2] ?? 0);
    }
    if (highest < low || lowest > high) continue;
    clipBelowOrAbove(CLIP_A, CLIP_B, low, true);
    if (CLIP_B.length === 0) continue;
    clipBelowOrAbove(CLIP_B, CLIP_A, high, false);
    for (let at = 0; at < CLIP_A.length; at += 3) out.push(CLIP_A[at] ?? 0, CLIP_A[at + 2] ?? 0);
  }
  return out;
}

function cross(o: GroundPoint, a: GroundPoint, b: GroundPoint): number {
  return (a.x - o.x) * (b.z - o.z) - (a.z - o.z) * (b.x - o.x);
}

/**
 * The convex hull of ground points (x, z pairs), counterclockwise seen from above with +X right
 * and +Z down the page, without repeated or collinear points (Andrew's monotone chain).
 */
export function convexHull2(points: ArrayLike<number>): GroundPoint[] {
  const sorted: GroundPoint[] = [];
  for (let at = 0; at + 1 < points.length; at += 2) {
    sorted.push({ x: points[at] ?? 0, z: points[at + 1] ?? 0 });
  }
  sorted.sort((a, b) => a.x - b.x || a.z - b.z);
  const unique = sorted.filter(
    (point, index) =>
      index === 0 || point.x !== sorted[index - 1]?.x || point.z !== sorted[index - 1]?.z,
  );
  if (unique.length < 3) return unique;
  const chain = (ordered: readonly GroundPoint[]): GroundPoint[] => {
    const kept: GroundPoint[] = [];
    for (const point of ordered) {
      for (;;) {
        const a = kept[kept.length - 2];
        const b = kept[kept.length - 1];
        if (a === undefined || b === undefined || cross(a, b, point) > 0) break;
        kept.pop();
      }
      kept.push(point);
    }
    // The last point of each chain starts the other one.
    kept.pop();
    return kept;
  };
  return [...chain(unique), ...chain([...unique].reverse())];
}

/** The value below which a share `quantile` of the sorted values lies. */
function quantileOf(sorted: readonly number[], quantile: number): number {
  if (sorted.length === 0) return 0;
  const index = Math.min(sorted.length - 1, Math.max(0, Math.floor(quantile * sorted.length)));
  return sorted[index] ?? 0;
}

/**
 * A circle that stands for a trunk or a post cut at a band: its center is the median of the
 * points, its radius the distance within which a share `quantile` of them lie, so a low branch
 * that reaches into the band does not widen the trunk. Undefined without points.
 */
export function trunkCircle(
  points: ArrayLike<number>,
  quantile: number,
): { readonly x: number; readonly z: number; readonly radius: number } | undefined {
  const xs: number[] = [];
  const zs: number[] = [];
  for (let at = 0; at + 1 < points.length; at += 2) {
    xs.push(points[at] ?? 0);
    zs.push(points[at + 1] ?? 0);
  }
  if (xs.length === 0) return undefined;
  xs.sort((a, b) => a - b);
  zs.sort((a, b) => a - b);
  const x = quantileOf(xs, 0.5);
  const z = quantileOf(zs, 0.5);
  const distances: number[] = [];
  for (let at = 0; at + 1 < points.length; at += 2) {
    distances.push(Math.hypot((points[at] ?? 0) - x, (points[at + 1] ?? 0) - z));
  }
  distances.sort((a, b) => a - b);
  return { x, z, radius: quantileOf(distances, quantile) };
}

/** The box around ground points (x, z pairs); undefined without points. */
export function groundBounds(
  points: ArrayLike<number>,
): { minX: number; maxX: number; minZ: number; maxZ: number } | undefined {
  if (points.length < 2) return undefined;
  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (let at = 0; at + 1 < points.length; at += 2) {
    const x = points[at] ?? 0;
    const z = points[at + 1] ?? 0;
    minX = Math.min(minX, x);
    maxX = Math.max(maxX, x);
    minZ = Math.min(minZ, z);
    maxZ = Math.max(maxZ, z);
  }
  return { minX, maxX, minZ, maxZ };
}

/** At most `count` of the points, spread evenly along them. */
function everyNth<T>(points: readonly T[], count: number): T[] {
  if (points.length <= count) return [...points];
  const kept: T[] = [];
  for (let index = 0; index < count; index += 1) {
    const point = points[Math.floor((index * points.length) / count)];
    if (point !== undefined) kept.push(point);
  }
  return kept;
}

/**
 * Points whose convex hull follows a rounded body (a rock) closely with few points: the model
 * is cut into `slices` horizontal bands, and the corners of each band's outline hull (at most
 * `cornersPerSlice`, spread along it) are kept
 * at the band's middle height, plus the outline of the lowest band at the base and of the
 * highest at the top. Far fewer points than the model has vertices, so a hull per copy is cheap.
 */
export function slicedHullPoints(
  geometry: SolidGeometry,
  slices: number,
  cornersPerSlice = 16,
): Float32Array {
  const { bottom, top } = heightRange(geometry);
  const height = top - bottom;
  const points: number[] = [];
  if (height <= 0) return new Float32Array(0);
  const outline: number[] = [];
  for (let slice = 0; slice < slices; slice += 1) {
    const low = bottom + (height * slice) / slices;
    const high = bottom + (height * (slice + 1)) / slices;
    outline.length = 0;
    bandOutline(geometry, low, high, outline);
    const hull = everyNth(convexHull2(outline), cornersPerSlice);
    const levels = [(low + high) / 2];
    if (slice === 0) levels.push(low);
    if (slice === slices - 1) levels.push(high);
    for (const y of levels) for (const point of hull) points.push(point.x, y, point.z);
  }
  return Float32Array.from(points);
}

/** The points of a convex outline standing from `bottom` to `top`. */
export function prismPoints(outline: readonly GroundPoint[], bottom: number, top: number) {
  const points = new Float32Array(outline.length * 6);
  outline.forEach((point, index) => {
    points.set([point.x, bottom, point.z, point.x, top, point.z], index * 6);
  });
  return points;
}
