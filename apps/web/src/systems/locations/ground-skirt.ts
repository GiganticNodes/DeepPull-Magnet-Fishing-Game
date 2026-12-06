/**
 * The skirt of a location's ground (ADR 0008 seams). The region terrain leaves out an exact
 * circle around a mounted location, but each level of the location's ground ends in a polygon
 * whose straight rim edges cut inside that circle: up to 0.57 m at Forest Lake's coarsest
 * level, so the void under the world showed through between the two grounds. The skirt fills
 * that sliver: from every rim edge of the ground out to the circle, sampled along the arc, and
 * on a little past the circle sloping down, where the region terrain covers it. Its vertices
 * carry the rim's own attributes (normal, texture coordinates, colors), so it reads as the
 * ground. Pure: plain arrays in, plain arrays out.
 *
 * Coordinates are those of the ground in its frame group: the circle is centered on the origin
 * of the xz plane, y is up.
 */

/** One vertex attribute besides the position: `itemSize` numbers per vertex. */
export interface SkirtAttribute {
  readonly name: string;
  readonly itemSize: number;
  readonly array: ArrayLike<number>;
}

export interface SkirtSource {
  /** x, y, z per vertex. */
  readonly position: ArrayLike<number>;
  /** Three vertex indices per triangle, or null for a list of triangles. */
  readonly index: ArrayLike<number> | null;
  readonly attributes: readonly SkirtAttribute[];
}

export interface SkirtOptions {
  /** The circle the region terrain leaves out. */
  readonly radius: number;
  /** A ground vertex this close to the circle lies on the rim. */
  readonly tolerance: number;
  /** The arc is sampled at least this often, in meters. */
  readonly arcStep: number;
  /** The skirt goes on this far past the circle, under the region terrain. */
  readonly outset: number;
  /** And sinks this much over that distance, so the terrain stays on top. */
  readonly drop: number;
}

export interface SkirtMesh {
  readonly position: Float32Array;
  readonly attributes: readonly {
    readonly name: string;
    readonly itemSize: number;
    readonly array: Float32Array;
  }[];
  readonly index: Uint32Array;
}

/**
 * The height the skirt takes on the circle at a point of the ground's plane, given the height
 * the rim has there. The region terrain ends on the circle at its own drawn height: a skirt that
 * stayed at the rim's height met it a few centimeters lower (down to 0.25 m around Bridge Creek),
 * and in grazing views the sky showed through that step as a thin bright line.
 */
export type ArcHeight = (x: number, z: number, rimHeight: number) => number;

export const SKIRT_OPTIONS: SkirtOptions = {
  radius: 75,
  tolerance: 0.05,
  arcStep: 1,
  outset: 0.5,
  drop: 0.25,
};

/** Positions closer than this are one vertex (the ground is split along its texture seams). */
const WELD_METERS = 1e-3;

function wrapAngle(angle: number): number {
  let value = angle;
  while (value > Math.PI) value -= 2 * Math.PI;
  while (value <= -Math.PI) value += 2 * Math.PI;
  return value;
}

/** The rim edges of a ground: boundary edges whose two ends lie on the circle. */
export function rimEdges(
  source: SkirtSource,
  options: SkirtOptions,
): (readonly [number, number])[] {
  const { position, index } = source;
  const vertexCount = Math.floor(position.length / 3);
  const corners = index === null ? vertexCount : index.length;
  const corner = (at: number): number => (index === null ? at : (index[at] ?? 0));
  // Weld by position, so a texture seam is not taken for an edge of the mesh.
  const welded = new Map<string, number>();
  const canonical = new Int32Array(vertexCount);
  for (let vertex = 0; vertex < vertexCount; vertex += 1) {
    const key = [0, 1, 2]
      .map((axis) => Math.round((position[vertex * 3 + axis] ?? 0) / WELD_METERS))
      .join(',');
    const known = welded.get(key);
    if (known === undefined) welded.set(key, vertex);
    canonical[vertex] = known ?? vertex;
  }
  const edges = new Map<string, { count: number; a: number; b: number }>();
  for (let at = 0; at + 2 < corners; at += 3) {
    const triangle = [corner(at), corner(at + 1), corner(at + 2)];
    for (let side = 0; side < 3; side += 1) {
      const a = triangle[side] ?? 0;
      const b = triangle[(side + 1) % 3] ?? 0;
      const ca = canonical[a] ?? a;
      const cb = canonical[b] ?? b;
      if (ca === cb) continue;
      const key = ca < cb ? `${ca},${cb}` : `${cb},${ca}`;
      const known = edges.get(key);
      if (known === undefined) edges.set(key, { count: 1, a, b });
      else known.count += 1;
    }
  }
  const onRim = (vertex: number): boolean =>
    Math.abs(
      Math.hypot(position[vertex * 3] ?? 0, position[vertex * 3 + 2] ?? 0) - options.radius,
    ) <= options.tolerance;
  const rim: (readonly [number, number])[] = [];
  for (const { count, a, b } of edges.values()) {
    if (count === 1 && onRim(a) && onRim(b)) rim.push([a, b]);
  }
  return rim;
}

/**
 * The skirt of one ground mesh, or undefined when the mesh has no edge on the circle. Faces
 * point up; the triangles between a rim edge and its arc fan out from the edge's first end.
 * The arc stands at `arcHeight` (the rim's own height without it), and the skirt sinks from it.
 */
export function buildGroundSkirt(
  source: SkirtSource,
  options: SkirtOptions = SKIRT_OPTIONS,
  arcHeight?: ArcHeight,
): SkirtMesh | undefined {
  const rim = rimEdges(source, options);
  if (rim.length === 0) return undefined;
  const positions: number[] = [];
  const values = source.attributes.map(() => [] as number[]);
  const indices: number[] = [];
  const { position } = source;

  /** Adds a vertex at a point with the attributes of `a` and `b` mixed by `t`. */
  const vertex = (x: number, y: number, z: number, a: number, b: number, t: number): number => {
    positions.push(x, y, z);
    for (const [slot, attribute] of source.attributes.entries()) {
      const out = values[slot];
      if (out === undefined) continue;
      for (let component = 0; component < attribute.itemSize; component += 1) {
        const first = attribute.array[a * attribute.itemSize + component] ?? 0;
        const second = attribute.array[b * attribute.itemSize + component] ?? 0;
        out.push(first + (second - first) * t);
      }
    }
    return positions.length / 3 - 1;
  };
  /** Adds a triangle facing up (or as it is when it stands upright). */
  const triangle = (a: number, b: number, c: number): void => {
    const ax = positions[a * 3] ?? 0;
    const az = positions[a * 3 + 2] ?? 0;
    const cross =
      ((positions[c * 3] ?? 0) - ax) * ((positions[b * 3 + 2] ?? 0) - az) -
      ((positions[c * 3 + 2] ?? 0) - az) * ((positions[b * 3] ?? 0) - ax);
    // `cross` is the y of the face normal (b - a) x (c - a): turn a face that points down.
    if (cross < 0) indices.push(a, c, b);
    else indices.push(a, b, c);
  };

  for (const [a, b] of rim) {
    const ax = position[a * 3] ?? 0;
    const ay = position[a * 3 + 1] ?? 0;
    const az = position[a * 3 + 2] ?? 0;
    const bx = position[b * 3] ?? 0;
    const by = position[b * 3 + 1] ?? 0;
    const bz = position[b * 3 + 2] ?? 0;
    const start = Math.atan2(az, ax);
    const sweep = wrapAngle(Math.atan2(bz, bx) - start);
    const steps = Math.max(1, Math.ceil((Math.abs(sweep) * options.radius) / options.arcStep));
    // The arc's corners stand just outside the circle (0.9 mm at 1 m steps), so its straight
    // edges touch the circle instead of cutting inside it. With the corners on the circle, the
    // arc stood straight over the rim's corners wherever the rim lies lower than the terrain's
    // edge (Bridge Creek's, by 0.18 m): the step from rim to arc was an exactly vertical wall,
    // which "facing up" could not turn, so half its faces faced out and were culled, and a
    // grazing view across the seam saw the sky under the terrain's edge as a dashed bright line.
    const reach = options.radius / Math.cos(Math.abs(sweep) / steps / 2);
    const first = vertex(ax, ay, az, a, b, 0);
    const last = vertex(bx, by, bz, a, b, 1);
    const arc: number[] = [];
    const outer: number[] = [];
    for (let step = 0; step <= steps; step += 1) {
      const t = step / steps;
      const angle = start + sweep * t;
      const rimHeight = ay + (by - ay) * t;
      const cos = Math.cos(angle);
      const sin = Math.sin(angle);
      const x = cos * reach;
      const z = sin * reach;
      const height = arcHeight === undefined ? rimHeight : arcHeight(x, z, rimHeight);
      arc.push(vertex(x, height, z, a, b, t));
      const far = options.radius + options.outset;
      outer.push(vertex(cos * far, height - options.drop, sin * far, a, b, t));
    }
    // From the edge to the arc: a fan from the edge's first end.
    for (let step = 0; step < steps; step += 1) {
      triangle(first, arc[step] ?? first, arc[step + 1] ?? first);
    }
    triangle(first, arc[steps] ?? first, last);
    // From the arc on past the circle, under the region terrain.
    for (let step = 0; step < steps; step += 1) {
      const a0 = arc[step] ?? first;
      const a1 = arc[step + 1] ?? first;
      const b0 = outer[step] ?? first;
      const b1 = outer[step + 1] ?? first;
      triangle(a0, b0, b1);
      triangle(a0, b1, a1);
    }
  }

  return {
    position: Float32Array.from(positions),
    attributes: source.attributes.map((attribute, slot) => ({
      name: attribute.name,
      itemSize: attribute.itemSize,
      array: Float32Array.from(values[slot] ?? []),
    })),
    index: Uint32Array.from(indices),
  };
}
