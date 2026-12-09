/**
 * The height of a triangle mesh seen from above (a location's ground collider, in world
 * coordinates): the highest of its triangles over a point. Built once from the triangles, binned
 * in square cells over x and z, so a query reads only the few triangles of one cell. Pure.
 */

/** Triangles of a mesh: xyz floats, three indices a triangle. */
export interface GroundTriangles {
  readonly vertices: Float32Array;
  readonly indices: Uint32Array;
}

/** The height of the ground at a point, or undefined where no triangle lies under it. */
export type GroundAt = (x: number, z: number) => number | undefined;

/** The side of a bin, in meters: a few triangles of a location's ground each. */
const BIN_METERS = 2;

/** A point on a triangle's edge counts as inside it, so no crack opens between two triangles. */
const EDGE_EPSILON = 1e-7;

/**
 * The ground of `meshes` (several meshes count as one): at `(x, z)` the highest triangle over
 * the point, undefined over nothing. Vertical triangles (walls) have no height of their own and
 * are left out; the tops on either side of a wall are its heights.
 */
export function meshGround(meshes: readonly GroundTriangles[]): GroundAt {
  let minX = Infinity;
  let minZ = Infinity;
  let maxX = -Infinity;
  let maxZ = -Infinity;
  for (const { vertices } of meshes) {
    for (let at = 0; at + 2 < vertices.length; at += 3) {
      const x = vertices[at] ?? 0;
      const z = vertices[at + 2] ?? 0;
      minX = Math.min(minX, x);
      maxX = Math.max(maxX, x);
      minZ = Math.min(minZ, z);
      maxZ = Math.max(maxZ, z);
    }
  }
  if (!Number.isFinite(minX)) return () => undefined;
  const columns = Math.max(1, Math.ceil((maxX - minX) / BIN_METERS) + 1);
  const rows = Math.max(1, Math.ceil((maxZ - minZ) / BIN_METERS) + 1);
  // Each triangle as nine floats (its corners), listed in every bin its box touches.
  const corners: number[] = [];
  const bins: number[][] = Array.from({ length: columns * rows }, () => []);
  for (const { vertices, indices } of meshes) {
    for (let at = 0; at + 2 < indices.length; at += 3) {
      const triangle: number[] = [];
      for (let corner = 0; corner < 3; corner += 1) {
        const vertex = (indices[at + corner] ?? 0) * 3;
        triangle.push(vertices[vertex] ?? 0, vertices[vertex + 1] ?? 0, vertices[vertex + 2] ?? 0);
      }
      const [ax = 0, , az = 0, bx = 0, , bz = 0, cx = 0, , cz = 0] = triangle;
      // Twice the area over x and z: a wall has none.
      if (Math.abs((bx - ax) * (cz - az) - (cx - ax) * (bz - az)) < 1e-9) continue;
      const id = corners.length / 9;
      corners.push(...triangle);
      const c0 = Math.floor((Math.min(ax, bx, cx) - minX) / BIN_METERS);
      const c1 = Math.floor((Math.max(ax, bx, cx) - minX) / BIN_METERS);
      const r0 = Math.floor((Math.min(az, bz, cz) - minZ) / BIN_METERS);
      const r1 = Math.floor((Math.max(az, bz, cz) - minZ) / BIN_METERS);
      for (let row = r0; row <= r1; row += 1) {
        for (let column = c0; column <= c1; column += 1) bins[row * columns + column]?.push(id);
      }
    }
  }
  const data = Float64Array.from(corners);
  return (x, z) => {
    const column = Math.floor((x - minX) / BIN_METERS);
    const row = Math.floor((z - minZ) / BIN_METERS);
    if (column < 0 || row < 0 || column >= columns || row >= rows) return undefined;
    let best: number | undefined;
    for (const id of bins[row * columns + column] ?? []) {
      const at = id * 9;
      const ax = data[at] ?? 0;
      const ay = data[at + 1] ?? 0;
      const az = data[at + 2] ?? 0;
      const bx = data[at + 3] ?? 0;
      const by = data[at + 4] ?? 0;
      const bz = data[at + 5] ?? 0;
      const cx = data[at + 6] ?? 0;
      const cy = data[at + 7] ?? 0;
      const cz = data[at + 8] ?? 0;
      const area = (bx - ax) * (cz - az) - (cx - ax) * (bz - az);
      const u = ((bx - x) * (cz - z) - (cx - x) * (bz - z)) / area;
      const v = ((cx - x) * (az - z) - (ax - x) * (cz - z)) / area;
      const w = 1 - u - v;
      if (u < -EDGE_EPSILON || v < -EDGE_EPSILON || w < -EDGE_EPSILON) continue;
      const y = u * ay + v * by + w * cy;
      if (best === undefined || y > best) best = y;
    }
    return best;
  };
}
