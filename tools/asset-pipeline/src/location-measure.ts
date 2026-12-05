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

/**
 * The triangles of the finest level of detail of a model, in its own frame. Skins are skipped.
 * Every triangle winds counterclockwise seen from its front, also under a mirroring node
 * transform (glTF reverses the winding there), so its facing can be read from its corners.
 */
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
    const mirrored =
      m[0] * (m[5] * m[10] - m[6] * m[9]) -
        m[4] * (m[1] * m[10] - m[2] * m[9]) +
        m[8] * (m[1] * m[6] - m[2] * m[5]) <
      0;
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
        if (a === undefined || b === undefined || c === undefined) continue;
        triangles.push(mirrored ? [a, c, b] : [a, b, c]);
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
 * normal leans more than `MIN_UP_SHARE` from up) do not count. With `facing` 'up' only the
 * surfaces whose front faces up count (a floor, not the underside of a slab).
 */
export function surfacesAt(
  triangles: readonly Triangle[],
  x: number,
  z: number,
  facing: 'any' | 'up' = 'any',
): number[] {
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
    if (facing === 'up' && ny < 0) continue;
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

/** The roadway through a bridge, in the frame group (see `SpanClearance` of the game data). */
export interface Clearance {
  readonly deckTop: number;
  readonly width: number;
  readonly height: number;
  readonly from: number;
  readonly to: number;
}

/** Steps of the walks along and across the deck. */
const DECK_STEP_METERS = 0.05;
/** A surface this close to the deck top is the deck. */
const DECK_TOLERANCE_METERS = 0.02;
/** The clear width is measured from this far above the deck: a curb or kick rail counts. */
const CURB_METERS = 0.1;
/** The clear height is read over this strip along the center line, this far to each side. */
const CENTER_STRIP_METERS = 0.5;
/** The clear height of a bridge with nothing over its deck (a pony truss, a slab). */
export const OPEN_SKY_METERS = 20;

/** The part of a convex polygon where `axis` (0 x, 1 y, 2 z) is at least or at most `value`. */
function clipPolygon(
  polygon: readonly Vec3[],
  axis: 0 | 1 | 2,
  value: number,
  keep: 'above' | 'below',
): Vec3[] {
  const inside = (point: Vec3) => (keep === 'above' ? point[axis] >= value : point[axis] <= value);
  const out: Vec3[] = [];
  for (let index = 0; index < polygon.length; index += 1) {
    const current = polygon[index];
    const next = polygon[(index + 1) % polygon.length];
    if (current === undefined || next === undefined) continue;
    if (inside(current)) out.push(current);
    if (inside(current) !== inside(next)) {
      const t = (value - current[axis]) / (next[axis] - current[axis]);
      out.push([
        current[0] + (next[0] - current[0]) * t,
        current[1] + (next[1] - current[1]) * t,
        current[2] + (next[2] - current[2]) * t,
      ]);
    }
  }
  return out;
}

/** The part of a triangle inside an axis aligned box (any bound may be infinite). */
function clipToBox(
  triangle: Triangle,
  min: readonly [number, number, number],
  max: readonly [number, number, number],
): Vec3[] {
  let polygon: Vec3[] = [...triangle];
  for (const axis of [0, 1, 2] as const) {
    if (Number.isFinite(min[axis])) polygon = clipPolygon(polygon, axis, min[axis], 'above');
    if (Number.isFinite(max[axis])) polygon = clipPolygon(polygon, axis, max[axis], 'below');
    if (polygon.length === 0) return polygon;
  }
  return polygon;
}

/** How far the deck reaches from the origin along `axis` (0 across, 2 along) in direction `sign`. */
function deckReach(
  triangles: readonly Triangle[],
  deckTop: number,
  axis: 0 | 2,
  sign: 1 | -1,
): number {
  const onDeck = (offset: number) => {
    const x = axis === 0 ? sign * offset : 0;
    const z = axis === 2 ? sign * offset : 0;
    return surfacesAt(triangles, x, z).some(
      (height) => Math.abs(height - deckTop) <= DECK_TOLERANCE_METERS,
    );
  };
  if (!onDeck(0)) throw new MeasureError(`the bridge has no deck at its middle (up ${deckTop}).`);
  let offset = 0;
  while (offset < 100 && onDeck(offset + DECK_STEP_METERS)) offset += DECK_STEP_METERS;
  // The edge lies within the next step: halve it down to a tenth of a millimeter.
  let beyond = offset + DECK_STEP_METERS;
  while (beyond - offset > 1e-4) {
    const middle = (offset + beyond) / 2;
    if (onDeck(middle)) offset = middle;
    else beyond = middle;
  }
  return offset;
}

/**
 * The deck top of the structures over a span at `toward` on the road's line (across 0): of the
 * structures' surfaces there that face up, the one nearest to `road`, the height of the road
 * profile there. The underside of a deck or slab is never the deck, even where the profile runs
 * at its height (a slab on flat ground with no ramp onto it).
 */
export function deckTopAt(triangles: readonly Triangle[], toward: number, road: number): number {
  const decks = surfacesAt(triangles, 0, toward, 'up');
  if (decks.length === 0) {
    throw new MeasureError(`the bridge has no deck on the road at toward ${toward} m.`);
  }
  return decks.reduce((best, height) =>
    Math.abs(height - road) < Math.abs(best - road) ? height : best,
  );
}

/**
 * The roadway through the structures over a span (the bridge, placed in the frame group): the
 * deck at `deckTop` under the middle of the span, how far it runs along the road (`from`, `to`),
 * the clear height from the deck to the lowest structure over the road's center line, and the
 * clear width between the nearest structure left and right of the road, from just above the deck
 * (`CURB_METERS`: a kick rail counts) up to the clear height, no wider than the deck itself.
 * Nothing stands within that width below that height (else the width would end at it), so the
 * box is clear everywhere: a knee plate low at a truss narrows the width, never the height.
 */
export function spanClearance(triangles: readonly Triangle[], deckTop: number): Clearance {
  const from = -deckReach(triangles, deckTop, 2, -1);
  const to = deckReach(triangles, deckTop, 2, 1);
  const deckLeft = deckReach(triangles, deckTop, 0, -1);
  const deckRight = deckReach(triangles, deckTop, 0, 1);
  let lowest = Number.POSITIVE_INFINITY;
  for (const triangle of triangles) {
    const part = clipToBox(
      triangle,
      [-CENTER_STRIP_METERS, deckTop + CURB_METERS, from],
      [CENTER_STRIP_METERS, Number.POSITIVE_INFINITY, to],
    );
    for (const point of part) lowest = Math.min(lowest, point[1]);
  }
  const height = Number.isFinite(lowest) ? lowest - deckTop : OPEN_SKY_METERS;
  let left = deckLeft;
  let right = deckRight;
  for (const triangle of triangles) {
    const part = clipToBox(
      triangle,
      [Number.NEGATIVE_INFINITY, deckTop + CURB_METERS, from],
      // Just under the clear height: the underside of the girder that sets it is not beside it.
      [Number.POSITIVE_INFINITY, deckTop + height - 1e-3, to],
    );
    if (part.length === 0) continue;
    const xs = part.map((point) => point[0]);
    const low = Math.min(...xs);
    const high = Math.max(...xs);
    if (low <= 0 && high >= 0) {
      left = 0;
      right = 0;
    } else if (high < 0) left = Math.min(left, -high);
    else right = Math.min(right, low);
  }
  return {
    deckTop: millimeters(deckTop),
    width: millimeters(left + right),
    height: millimeters(height),
    from: millimeters(from),
    to: millimeters(to),
  };
}
