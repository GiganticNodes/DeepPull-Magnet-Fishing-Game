/**
 * The wet band of a shore: a strip along the edge of a water surface, lying a little above the
 * water, from a short way over the water to a little way up the bank. Its shader
 * (`water-material.ts`) darkens the ground it sees through itself where that ground stands just
 * above the water, so a band of wet sand or mud follows every shore whatever its outline. Here
 * only its geometry, from the triangles of the water surface: every edge used by a single
 * triangle is a shore edge, and each becomes a quad pushed out away from its triangle. Pure.
 */

export interface BandMesh {
  readonly positions: Float32Array;
  /** Straight up at every corner: the band lies flat over the water. */
  readonly normals: Float32Array;
  readonly indices: Uint32Array;
}

/** How far the band reaches over the water and up the bank from the edge, in meters. */
export const BAND_INWARD = 0.4;
export const BAND_OUTWARD = 2.2;

/** A key for a corner, welded to the millimeter so strips of separate triangles still match. */
function cornerKey(x: number, z: number): string {
  return `${Math.round(x * 1000)}:${Math.round(z * 1000)}`;
}

/**
 * The band of a water surface given by its triangles (`positions` x, y, z per vertex; `indices`
 * three per triangle, or null for unindexed triangles), in the surface's own space, at height
 * `lift` above it.
 */
export function shoreBand(
  positions: ArrayLike<number>,
  indices: ArrayLike<number> | null,
  lift: number,
  inward: number = BAND_INWARD,
  outward: number = BAND_OUTWARD,
): BandMesh {
  const count = indices === null ? positions.length / 3 : indices.length;
  const corner = (at: number): number => (indices === null ? at : (indices[at] ?? 0));
  const x = (vertex: number): number => positions[vertex * 3] ?? 0;
  const y = (vertex: number): number => positions[vertex * 3 + 1] ?? 0;
  const z = (vertex: number): number => positions[vertex * 3 + 2] ?? 0;

  // Count every edge by its welded corners; remember one triangle that holds it.
  interface Edge {
    uses: number;
    a: number;
    b: number;
    opposite: number;
  }
  const edges = new Map<string, Edge>();
  for (let triangle = 0; triangle + 2 < count; triangle += 3) {
    const vertices = [corner(triangle), corner(triangle + 1), corner(triangle + 2)];
    for (let side = 0; side < 3; side += 1) {
      const a = vertices[side] ?? 0;
      const b = vertices[(side + 1) % 3] ?? 0;
      const opposite = vertices[(side + 2) % 3] ?? 0;
      const ka = cornerKey(x(a), z(a));
      const kb = cornerKey(x(b), z(b));
      if (ka === kb) continue;
      const key = ka < kb ? `${ka}|${kb}` : `${kb}|${ka}`;
      const known = edges.get(key);
      if (known === undefined) edges.set(key, { uses: 1, a, b, opposite });
      else known.uses += 1;
    }
  }

  const out: number[] = [];
  const index: number[] = [];
  for (const edge of edges.values()) {
    if (edge.uses !== 1) continue;
    const ax = x(edge.a);
    const az = z(edge.a);
    const bx = x(edge.b);
    const bz = z(edge.b);
    const length = Math.hypot(bx - ax, bz - az);
    if (length < 1e-4) continue;
    // The normal of the edge in the plane, turned away from the triangle's third corner.
    let nx = -(bz - az) / length;
    let nz = (bx - ax) / length;
    const mx = (ax + bx) / 2;
    const mz = (az + bz) / 2;
    if ((x(edge.opposite) - mx) * nx + (z(edge.opposite) - mz) * nz > 0) {
      nx = -nx;
      nz = -nz;
    }
    // Stretch along the edge too, so the quads of a bent shore overlap at their corners.
    const tx = ((bx - ax) / length) * Math.min(outward, length) * 0.5;
    const tz = ((bz - az) / length) * Math.min(outward, length) * 0.5;
    const ay = y(edge.a) + lift;
    const by = y(edge.b) + lift;
    const base = out.length / 3;
    out.push(
      ax - nx * inward - tx,
      ay,
      az - nz * inward - tz,
      bx - nx * inward + tx,
      by,
      bz - nz * inward + tz,
      bx + nx * outward + tx,
      by,
      bz + nz * outward + tz,
      ax + nx * outward - tx,
      ay,
      az + nz * outward - tz,
    );
    // Faces up (+Y) whichever way the edge runs: the cross product of the first two sides of
    // (inner a, inner b, outer b) has a positive y for a counter clockwise turn seen from above.
    const e1x = bx - ax;
    const e1z = bz - az;
    const e2x = bx - ax + nx * (outward + inward);
    const e2z = bz - az + nz * (outward + inward);
    const upward = e1z * e2x - e1x * e2z > 0;
    if (upward) index.push(base, base + 1, base + 2, base, base + 2, base + 3);
    else index.push(base, base + 2, base + 1, base, base + 3, base + 2);
  }
  const normals = new Float32Array(out.length);
  for (let at = 1; at < normals.length; at += 3) normals[at] = 1;
  return { positions: Float32Array.from(out), normals, indices: Uint32Array.from(index) };
}
