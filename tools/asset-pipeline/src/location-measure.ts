import { Primitive, type Document, type Node } from '@gltf-transform/core';
import type { LayoutPlacement, SectionPoint } from '@deeppull/game-data';

/**
 * Measurements of a location's ground that the game needs before or without the geometry: the
 * surface the road follows over the Bridge Creek span and the creek's cross section where it
 * leaves the area. They are taken here, on the exported GLBs, and shipped in the location JSON,
 * so the game reads them instead of copying numbers from a report. Pure geometry on glTF
 * Transform documents.
 *
 * Triangles are in the frame group of the location (the group at the frame origin turned by its
 * heading): x is `-across`, y is `up`, z is `toward`. The ground GLB stands in that group as it
 * is, and a placement at `(-across, up, toward)` turned about +Y by `rotationY + PI` and scaled.
 */

export type Vec3 = readonly [number, number, number];
export type Triangle = readonly [Vec3, Vec3, Vec3];

const LOD_NAME = /_LOD(\d+)$/;

/** A surface steeper than this share of its normal along y is a wall, not something to drive on. */
const MIN_UP_SHARE = 0.3;

/** The level of detail a node belongs to: its own `_LOD<n>` name or its nearest named ancestor's. */
function levelOfNode(node: Node): number {
  for (let current: Node | null = node; current !== null; current = current.getParentNode()) {
    const match = LOD_NAME.exec(current.getName());
    if (match?.[1] !== undefined) return Number(match[1]);
  }
  return 0;
}

/** The triangles of the finest level of detail of a model, in its own frame. Skins are skipped. */
export function finestTriangles(document: Document): Triangle[] {
  const nodes = document
    .getRoot()
    .listNodes()
    .filter((node) => node.getMesh() !== null && node.getSkin() === null);
  if (nodes.length === 0) return [];
  const finest = Math.min(...nodes.map(levelOfNode));
  const triangles: Triangle[] = [];
  const element: number[] = [];
  for (const node of nodes) {
    if (levelOfNode(node) !== finest) continue;
    const m = node.getWorldMatrix();
    for (const primitive of node.getMesh()?.listPrimitives() ?? []) {
      if (primitive.getMode() !== Primitive.Mode.TRIANGLES) continue;
      const position = primitive.getAttribute('POSITION');
      if (position === null) continue;
      const points: Vec3[] = [];
      for (let index = 0; index < position.getCount(); index += 1) {
        position.getElement(index, element);
        const [x = 0, y = 0, z = 0] = element;
        points.push([
          m[0] * x + m[4] * y + m[8] * z + m[12],
          m[1] * x + m[5] * y + m[9] * z + m[13],
          m[2] * x + m[6] * y + m[10] * z + m[14],
        ]);
      }
      const indices = primitive.getIndices();
      const count = indices === null ? points.length : indices.getCount();
      const corner = (at: number): Vec3 | undefined =>
        points[indices === null ? at : indices.getScalar(at)];
      for (let at = 0; at + 2 < count; at += 3) {
        const a = corner(at);
        const b = corner(at + 1);
        const c = corner(at + 2);
        if (a !== undefined && b !== undefined && c !== undefined) triangles.push([a, b, c]);
      }
    }
  }
  return triangles;
}

/** The triangles of a model placed in the frame group by a layout placement. */
export function placeTriangles(
  triangles: readonly Triangle[],
  placement: Pick<LayoutPlacement, 'across' | 'up' | 'toward' | 'rotationY' | 'scale'>,
): Triangle[] {
  const yaw = placement.rotationY + Math.PI;
  const sin = Math.sin(yaw);
  const cos = Math.cos(yaw);
  const s = placement.scale;
  const place = ([x, y, z]: Vec3): Vec3 => [
    -placement.across + (x * cos + z * sin) * s,
    placement.up + y * s,
    placement.toward + (-x * sin + z * cos) * s,
  ];
  return triangles.map(([a, b, c]) => [place(a), place(b), place(c)]);
}

/**
 * Heights of every surface a vertical line at (x, z) meets, lowest first; walls (surfaces whose
 * normal leans more than `MIN_UP_SHARE` from up) do not count.
 */
export function surfacesAt(triangles: readonly Triangle[], x: number, z: number): number[] {
  const heights: number[] = [];
  for (const [a, b, c] of triangles) {
    if (
      x < Math.min(a[0], b[0], c[0]) ||
      x > Math.max(a[0], b[0], c[0]) ||
      z < Math.min(a[2], b[2], c[2]) ||
      z > Math.max(a[2], b[2], c[2])
    ) {
      continue;
    }
    const e1x = b[0] - a[0];
    const e1y = b[1] - a[1];
    const e1z = b[2] - a[2];
    const e2x = c[0] - a[0];
    const e2y = c[1] - a[1];
    const e2z = c[2] - a[2];
    const nx = e1y * e2z - e1z * e2y;
    const ny = e1z * e2x - e1x * e2z;
    const nz = e1x * e2y - e1y * e2x;
    const length = Math.hypot(nx, ny, nz);
    if (length < 1e-12 || Math.abs(ny) < MIN_UP_SHARE * length) continue;
    // Barycentric coordinates in the xz plane.
    const det = e1x * e2z - e2x * e1z;
    if (Math.abs(det) < 1e-12) continue;
    const px = x - a[0];
    const pz = z - a[2];
    const u = (px * e2z - e2x * pz) / det;
    const v = (e1x * pz - px * e1z) / det;
    if (u < -1e-9 || v < -1e-9 || u + v > 1 + 1e-9) continue;
    heights.push(a[1] + u * e1y + v * e2y);
  }
  return heights.sort((first, second) => first - second);
}

/** Thrown when a location's ground cannot be measured: the message names the place. */
export class MeasureError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'MeasureError';
  }
}

/** Rounds a measured length to millimeters, as the layouts write them. */
function millimeters(value: number): number {
  return Math.round(value * 1000) / 1000;
}

/**
 * The surface the road follows along `across` 0 from `toward` -half to +half: at the first
 * sample the surface nearest to `start` (the region road's height), at every next one the
 * surface nearest to the one before, so the line climbs a ramp onto a deck and stays on it,
 * never jumping up to the beams over a deck or down to the bed under it.
 */
export function roadProfile(
  triangles: readonly Triangle[],
  options: { readonly half: number; readonly step: number; readonly start: number },
): SectionPoint[] {
  const line = triangles.filter(
    ([a, b, c]) => Math.min(a[0], b[0], c[0]) <= 0 && Math.max(a[0], b[0], c[0]) >= 0,
  );
  const steps = Math.max(1, Math.round((2 * options.half) / options.step));
  const profile: SectionPoint[] = [];
  let previous = options.start;
  for (let index = 0; index <= steps; index += 1) {
    const toward = -options.half + (2 * options.half * index) / steps;
    const heights = surfacesAt(line, 0, toward);
    if (heights.length === 0) {
      throw new MeasureError(`the road has no surface at toward ${toward.toFixed(2)} m.`);
    }
    let best = heights[0] ?? previous;
    for (const height of heights) {
      if (Math.abs(height - previous) < Math.abs(best - previous)) best = height;
    }
    previous = best;
    profile.push([millimeters(toward), millimeters(best)]);
  }
  return profile;
}

/**
 * The topmost surface across a channel from `toward` `from` to `to`, each sample at the `across`
 * that `across(toward)` gives: a fixed line, or where the sample's line crosses a circle.
 */
export function crossSectionAt(
  triangles: readonly Triangle[],
  options: {
    readonly across: number | ((toward: number) => number);
    readonly from: number;
    readonly to: number;
    readonly step: number;
  },
): SectionPoint[] {
  const { across } = options;
  const acrossOf = typeof across === 'number' ? () => across : across;
  const steps = Math.max(1, Math.round((options.to - options.from) / options.step));
  const section: SectionPoint[] = [];
  for (let index = 0; index <= steps; index += 1) {
    const toward = options.from + ((options.to - options.from) * index) / steps;
    const at = acrossOf(toward);
    const top = surfacesAt(triangles, -at, toward).at(-1);
    if (top === undefined) {
      throw new MeasureError(
        `the ground has no surface at across ${at.toFixed(2)} m, toward ${toward.toFixed(2)} m.`,
      );
    }
    section.push([millimeters(toward), millimeters(top)]);
  }
  return section;
}

/**
 * The `across` where the line at `toward` crosses a circle of `radius` around the frame origin,
 * `inset` meters inside it, on the side of `sign`.
 */
export function acrossOnCircle(
  radius: number,
  inset: number,
  sign: 1 | -1,
): (toward: number) => number {
  return (toward) => sign * (Math.sqrt(Math.max(0, radius * radius - toward * toward)) - inset);
}
