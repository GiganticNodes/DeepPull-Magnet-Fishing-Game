import { ROAD_LIFT, profileOf } from './road-mesh.ts';

/**
 * The thin ground layers that lie on the flat ground of Town and the settlements, one over the
 * other: the region terrain, the narrow ways (Town's paths, the lots' footpaths and driveways),
 * the paving (Town's square, the lots' forecourts), then the road surface. Two layers drawn over the same spot at the same height fight
 * for the depth buffer (stripes that crawl as the camera moves), and two that cross at a grazing
 * angle flicker along the crossing. So wherever two layers overlap seen from above, the upper one
 * lies at least `GROUND_LAYER_GAP` over the lower one, everywhere: they never touch, and they
 * never cross. `ground-layers.test.ts` measures the drawn triangles. Pure.
 */

/**
 * The least height between two ground layers drawn over the same spot, in meters. The depth
 * buffer resolves a few millimeters even from the aerial camera over Town, and the gap only grows
 * in depth as the view grazes the ground; an object standing on a layer never shows it.
 */
export const GROUND_LAYER_GAP = 0.005;

/**
 * The lowest point of the drawn road surface above the flat ground: the outer edges of the
 * asphalt's shoulders and the track's verges (the heights of a cross section do not depend on
 * the road's width). The deck of the bridge lies higher.
 */
export const ROAD_SURFACE_BOTTOM =
  ROAD_LIFT +
  Math.min(...(['asphalt', 'track'] as const).flatMap((surface) => profileOf(surface, 6).heights));

/**
 * The top of the paving: Town's square and the forecourts of the roadside lots. One gap under
 * the road, which crosses the square and the lots' road ends.
 */
export const PAVING_TOP = ROAD_SURFACE_BOTTOM - GROUND_LAYER_GAP;

/**
 * The top of the narrow ways that run onto the paving: Town's paths, which start under the
 * square's edge, and the lots' footpaths and driveways (the farms' of packed earth). One gap
 * under the paving, one gap over the ground.
 */
export const WAY_TOP = PAVING_TOP - GROUND_LAYER_GAP;

/** One triangle of a layer that faces up, with what a height query needs. */
interface TopTriangle {
  readonly ax: number;
  readonly ay: number;
  readonly az: number;
  readonly bx: number;
  readonly by: number;
  readonly bz: number;
  readonly cx: number;
  readonly cy: number;
  readonly cz: number;
  readonly minX: number;
  readonly maxX: number;
  readonly minZ: number;
  readonly maxZ: number;
}

/** The faces of a ground layer seen from above, indexed for height queries. */
export interface GroundSurface {
  readonly minX: number;
  readonly maxX: number;
  readonly minZ: number;
  readonly maxZ: number;
  readonly cell: number;
  readonly cells: ReadonlyMap<string, readonly TopTriangle[]>;
}

/** A triangle counts as part of the top of a layer when its normal points this far up. */
const TOP_NORMAL_Y = 0.5;

/**
 * The top of a layer from its unindexed triangles (nine floats each, world coordinates): every
 * triangle whose face points up, whichever way it is wound. Sides and bottoms are left out.
 */
export function groundSurface(positions: ArrayLike<number>, cell = 4): GroundSurface {
  const cells = new Map<string, TopTriangle[]>();
  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (let at = 0; at + 8 < positions.length; at += 9) {
    const ax = positions[at] ?? 0;
    const ay = positions[at + 1] ?? 0;
    const az = positions[at + 2] ?? 0;
    const bx = positions[at + 3] ?? 0;
    const by = positions[at + 4] ?? 0;
    const bz = positions[at + 5] ?? 0;
    const cx = positions[at + 6] ?? 0;
    const cy = positions[at + 7] ?? 0;
    const cz = positions[at + 8] ?? 0;
    const ux = bx - ax;
    const uy = by - ay;
    const uz = bz - az;
    const vx = cx - ax;
    const vy = cy - ay;
    const vz = cz - az;
    const nx = uy * vz - uz * vy;
    const ny = uz * vx - ux * vz;
    const nz = ux * vy - uy * vx;
    const length = Math.hypot(nx, ny, nz);
    if (length === 0 || Math.abs(ny) / length < TOP_NORMAL_Y) continue;
    // A downward face is the bottom of a slab only when the layer is closed; a ribbon's faces
    // all point up. Keep the faces that point up.
    if (ny < 0) continue;
    const triangle: TopTriangle = {
      ax,
      ay,
      az,
      bx,
      by,
      bz,
      cx,
      cy,
      cz,
      minX: Math.min(ax, bx, cx),
      maxX: Math.max(ax, bx, cx),
      minZ: Math.min(az, bz, cz),
      maxZ: Math.max(az, bz, cz),
    };
    minX = Math.min(minX, triangle.minX);
    maxX = Math.max(maxX, triangle.maxX);
    minZ = Math.min(minZ, triangle.minZ);
    maxZ = Math.max(maxZ, triangle.maxZ);
    for (let i = Math.floor(triangle.minX / cell); i <= Math.floor(triangle.maxX / cell); i += 1) {
      for (
        let j = Math.floor(triangle.minZ / cell);
        j <= Math.floor(triangle.maxZ / cell);
        j += 1
      ) {
        const key = `${i},${j}`;
        const list = cells.get(key);
        if (list === undefined) cells.set(key, [triangle]);
        else list.push(triangle);
      }
    }
  }
  return { minX, maxX, minZ, maxZ, cell, cells };
}

/** The highest top face of a layer over a point, or undefined where the layer is not. */
export function surfaceHeight(surface: GroundSurface, x: number, z: number): number | undefined {
  const list = surface.cells.get(`${Math.floor(x / surface.cell)},${Math.floor(z / surface.cell)}`);
  if (list === undefined) return undefined;
  let height: number | undefined;
  for (const t of list) {
    if (x < t.minX || x > t.maxX || z < t.minZ || z > t.maxZ) continue;
    // Barycentric coordinates in the ground plane.
    const d = (t.bz - t.cz) * (t.ax - t.cx) + (t.cx - t.bx) * (t.az - t.cz);
    if (d === 0) continue;
    const u = ((t.bz - t.cz) * (x - t.cx) + (t.cx - t.bx) * (z - t.cz)) / d;
    const v = ((t.cz - t.az) * (x - t.cx) + (t.ax - t.cx) * (z - t.cz)) / d;
    const w = 1 - u - v;
    // Strictly inside: a layer that only meets another along an edge does not overlap it.
    const inset = 1e-6;
    if (u <= inset || v <= inset || w <= inset) continue;
    const y = u * t.ay + v * t.by + w * t.cy;
    if (height === undefined || y > height) height = y;
  }
  return height;
}

/** The closest approach of two overlapping layers, as `layerGap` measures it. */
export interface LayerGap {
  /** The least height of the upper layer over the lower one where both are drawn. */
  readonly gap: number;
  readonly x: number;
  readonly z: number;
  /** Points where both layers are drawn; 0 when they never overlap. */
  readonly overlap: number;
}

/**
 * How far `upper` lies over `lower` where both are drawn, sampled every `step` meters over the
 * box both cover (or over `within`). Negative where the layers cross.
 */
export function layerGap(
  lower: GroundSurface,
  upper: GroundSurface,
  step = 0.1,
  within?: {
    readonly minX: number;
    readonly maxX: number;
    readonly minZ: number;
    readonly maxZ: number;
  },
): LayerGap {
  const minX = Math.max(lower.minX, upper.minX, within?.minX ?? -Infinity);
  const maxX = Math.min(lower.maxX, upper.maxX, within?.maxX ?? Infinity);
  const minZ = Math.max(lower.minZ, upper.minZ, within?.minZ ?? -Infinity);
  const maxZ = Math.min(lower.maxZ, upper.maxZ, within?.maxZ ?? Infinity);
  let result: LayerGap = { gap: Infinity, x: 0, z: 0, overlap: 0 };
  let overlap = 0;
  // Start half a step in, so samples never sit on the edges the layers are built along.
  for (let x = minX + step / 2; x <= maxX; x += step) {
    for (let z = minZ + step / 2; z <= maxZ; z += step) {
      const below = surfaceHeight(lower, x, z);
      if (below === undefined) continue;
      const above = surfaceHeight(upper, x, z);
      if (above === undefined) continue;
      overlap += 1;
      const gap = above - below;
      if (gap < result.gap) result = { gap, x, z, overlap: 0 };
    }
  }
  return { ...result, overlap };
}
