/**
 * The rope as a thin tube with a triangular cross section around a line of points (pure, no
 * engine): one small mesh whose vertices move every frame, drawn in one call. The indices never
 * change; `ropeTube` rewrites the positions and the normals in place.
 */

/** Sides of the tube's cross section. */
export const ROPE_SIDES = 3;

/** The indices of a tube of `points` points: two triangles per side per segment. */
export function ropeIndices(points: number): Uint16Array {
  const segments = Math.max(0, points - 1);
  const indices = new Uint16Array(segments * ROPE_SIDES * 6);
  let at = 0;
  for (let segment = 0; segment < segments; segment += 1) {
    for (let side = 0; side < ROPE_SIDES; side += 1) {
      const next = (side + 1) % ROPE_SIDES;
      const a = segment * ROPE_SIDES + side;
      const b = segment * ROPE_SIDES + next;
      const c = (segment + 1) * ROPE_SIDES + side;
      const d = (segment + 1) * ROPE_SIDES + next;
      indices.set([a, c, b, b, c, d], at);
      at += 6;
    }
  }
  return indices;
}

/**
 * Writes the tube around `count` points of `line` (x, y, z each) into `positions` and `normals`
 * (`count * ROPE_SIDES` vertices). The ring at each point is square to the line there.
 */
export function ropeTube(
  line: Float32Array,
  count: number,
  radius: number,
  positions: Float32Array,
  normals: Float32Array,
): void {
  for (let index = 0; index < count; index += 1) {
    const before = Math.max(0, index - 1);
    const after = Math.min(count - 1, index + 1);
    let tx = (line[after * 3] ?? 0) - (line[before * 3] ?? 0);
    let ty = (line[after * 3 + 1] ?? 0) - (line[before * 3 + 1] ?? 0);
    let tz = (line[after * 3 + 2] ?? 0) - (line[before * 3 + 2] ?? 0);
    const length = Math.hypot(tx, ty, tz) || 1;
    tx /= length;
    ty /= length;
    tz /= length;
    // A side vector square to the tangent: across the up axis, or across x on a plumb line.
    let ux = tz;
    let uy = 0;
    let uz = -tx;
    let side = Math.hypot(ux, uy, uz);
    if (side < 1e-4) {
      ux = 0;
      uy = -tz;
      uz = ty;
      side = Math.hypot(ux, uy, uz) || 1;
    }
    ux /= side;
    uy /= side;
    uz /= side;
    // The third axis: tangent cross side.
    const vx = ty * uz - tz * uy;
    const vy = tz * ux - tx * uz;
    const vz = tx * uy - ty * ux;
    for (let corner = 0; corner < ROPE_SIDES; corner += 1) {
      const angle = (corner / ROPE_SIDES) * Math.PI * 2;
      const nx = Math.cos(angle) * ux + Math.sin(angle) * vx;
      const ny = Math.cos(angle) * uy + Math.sin(angle) * vy;
      const nz = Math.cos(angle) * uz + Math.sin(angle) * vz;
      const vertex = (index * ROPE_SIDES + corner) * 3;
      positions[vertex] = (line[index * 3] ?? 0) + nx * radius;
      positions[vertex + 1] = (line[index * 3 + 1] ?? 0) + ny * radius;
      positions[vertex + 2] = (line[index * 3 + 2] ?? 0) + nz * radius;
      normals[vertex] = nx;
      normals[vertex + 1] = ny;
      normals[vertex + 2] = nz;
    }
  }
}
