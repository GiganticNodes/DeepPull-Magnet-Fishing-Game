/**
 * The math of the far tree impostors, in TypeScript: the same steps the impostor shader takes
 * (`impostor-material.ts`), kept here pure so tests can pin them. The views follow the bake's
 * conventions (`tools/asset-pipeline/src/impostor/layout.ts`; its tests pin the same numbers):
 *
 * - A view at azimuth angle `theta` (from +Z toward +X) and elevation `phi` looks along
 *   `-toward`, with `toward = (sin theta cos phi, sin phi, cos theta cos phi)`,
 *   `right = (cos theta, 0, -sin theta)`, `up = toward x right`.
 * - The atlas holds a column per azimuth and a row per elevation, the horizon on top; in a view,
 *   `u` runs along `right` and `v` runs down from the top.
 *
 * The quad of a far tree faces the camera through the center of the model's bounding sphere.
 * Its texels come from the two azimuths and the two elevations around the camera's direction,
 * blended by how close each is, so turning around a tree never pops from one picture to the
 * next. Each view is sampled where the camera's ray through the quad meets that view's plane,
 * which keeps the four pictures on top of each other.
 */

export type Vec3 = readonly [number, number, number];

export interface ViewBasis {
  readonly toward: Vec3;
  readonly right: Vec3;
  readonly up: Vec3;
}

/** What the views need to know about an atlas. */
export interface ViewGrid {
  readonly azimuths: number;
  readonly rows: number;
  /** Elevation between two rows, in radians. */
  readonly rowStep: number;
  /**
   * The share of each step, at either end, where the nearest view shows alone (0 to under 0.5;
   * 0, the default, blends across the whole step). Hard edged buildings use a narrow blend so
   * two views ghost over each other only near the middle of a step.
   */
  readonly edge?: number;
}

/** A blend weight across a step, narrowed to the middle `1 - 2 * edge` of it. */
export function narrowBlend(weight: number, edge = 0): number {
  if (edge <= 0) return weight;
  return Math.min(1, Math.max(0, (weight - edge) / (1 - 2 * edge)));
}

export function viewBasis(theta: number, phi: number): ViewBasis {
  const sinT = Math.sin(theta);
  const cosT = Math.cos(theta);
  const sinP = Math.sin(phi);
  const cosP = Math.cos(phi);
  return {
    toward: [sinT * cosP, sinP, cosT * cosP],
    right: [cosT, 0, -sinT],
    up: [-sinT * sinP, cosP, -cosT * sinP],
  };
}

function dot(a: Vec3, b: Vec3): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

function normalize(v: Vec3): Vec3 {
  const length = Math.hypot(v[0], v[1], v[2]) || 1;
  return [v[0] / length, v[1] / length, v[2] / length];
}

/** One of the four views a quad blends, and its share. */
export interface ViewSample {
  readonly column: number;
  readonly row: number;
  readonly weight: number;
}

/** The highest elevation the atlas holds, in radians. */
export function topElevation(grid: ViewGrid): number {
  return (grid.rows - 1) * grid.rowStep;
}

/**
 * The four views to blend for a camera in direction `toward` from the sphere's center (in the
 * model's frame, unit length): the two azimuths and the two rows around it. Elevations below the
 * horizon use the horizon row, above the top row the top row. The weights add up to 1.
 */
export function viewSamples(grid: ViewGrid, toward: Vec3): readonly ViewSample[] {
  const theta = Math.atan2(toward[0], toward[2]);
  const turn = (((theta / (2 * Math.PI)) % 1) + 1) % 1;
  const column = turn * grid.azimuths;
  const a0 = Math.floor(column) % grid.azimuths;
  const a1 = (a0 + 1) % grid.azimuths;
  const wa = narrowBlend(column - Math.floor(column), grid.edge);
  const phi = Math.asin(Math.min(1, Math.max(-1, toward[1])));
  const clamped = Math.min(topElevation(grid), Math.max(0, phi));
  const row = grid.rowStep > 0 ? clamped / grid.rowStep : 0;
  const e0 = Math.min(grid.rows - 1, Math.floor(row));
  const e1 = Math.min(grid.rows - 1, e0 + 1);
  const we = narrowBlend(Math.min(1, Math.max(0, row - e0)), grid.edge);
  return [
    { column: a0, row: e0, weight: (1 - wa) * (1 - we) },
    { column: a1, row: e0, weight: wa * (1 - we) },
    { column: a0, row: e1, weight: (1 - wa) * we },
    { column: a1, row: e1, weight: wa * we },
  ];
}

/** The basis of the view in one atlas cell. */
export function cellBasis(grid: ViewGrid, column: number, row: number): ViewBasis {
  return viewBasis((2 * Math.PI * column) / grid.azimuths, row * grid.rowStep);
}

/**
 * The quad's basis for a camera in direction `toward`: it faces the camera, its right edge
 * stays horizontal. Straight above the tree it keeps +X as its right.
 */
export function quadBasis(toward: Vec3): ViewBasis {
  const flat = Math.hypot(toward[0], toward[2]);
  const right: Vec3 = flat < 1e-5 ? [1, 0, 0] : [toward[2] / flat, 0, -toward[0] / flat];
  const up: Vec3 = [
    toward[1] * right[2] - toward[2] * right[1],
    toward[2] * right[0] - toward[0] * right[2],
    toward[0] * right[1] - toward[1] * right[0],
  ];
  return { toward, right, up };
}

/** A corner of the quad (`x`, `y` from -1 to 1) in the model's frame. */
export function quadCorner(toward: Vec3, center: Vec3, radius: number, x: number, y: number): Vec3 {
  const { right, up } = quadBasis(toward);
  return [
    center[0] + (right[0] * x + up[0] * y) * radius,
    center[1] + (right[1] * x + up[1] * y) * radius,
    center[2] + (right[2] * x + up[2] * y) * radius,
  ];
}

/**
 * Where a point of the quad samples one view: the camera's ray (along `toward`) through the
 * point meets the plane of that view, and that spot's `u`, `v` in the view (0 to 1).
 */
export function viewUv(
  point: Vec3,
  toward: Vec3,
  view: ViewBasis,
  center: Vec3,
  radius: number,
): { readonly u: number; readonly v: number } {
  const offset: Vec3 = [point[0] - center[0], point[1] - center[1], point[2] - center[2]];
  const along = dot(offset, view.toward) / Math.max(1e-4, dot(toward, view.toward));
  const onPlane: Vec3 = [
    offset[0] - toward[0] * along,
    offset[1] - toward[1] * along,
    offset[2] - toward[2] * along,
  ];
  return {
    u: 0.5 + (0.5 * dot(onPlane, view.right)) / radius,
    v: 0.5 - (0.5 * dot(onPlane, view.up)) / radius,
  };
}

/** The direction from the sphere's center to a camera at `camera`, both in the model's frame. */
export function towardCamera(camera: Vec3, center: Vec3): Vec3 {
  return normalize([camera[0] - center[0], camera[1] - center[1], camera[2] - center[2]]);
}

/**
 * A camera in world space, seen from a copy of the model at `(x, y, z)` turned by `heading` about
 * +Y and scaled by `scale`: the inverse of the copy's matrix (`InstanceBatch.push`).
 */
export function cameraInModel(
  camera: Vec3,
  x: number,
  y: number,
  z: number,
  heading: number,
  scale: number,
): Vec3 {
  const dx = camera[0] - x;
  const dy = camera[1] - y;
  const dz = camera[2] - z;
  const cos = Math.cos(heading);
  const sin = Math.sin(heading);
  return [(cos * dx - sin * dz) / scale, dy / scale, (sin * dx + cos * dz) / scale];
}

// Crossfade.

/**
 * How far an impostor has faded in at `distance` meters on the ground from the camera: 0 up to
 * `from`, 1 from `from + width` on, linear between. The model's levels fade out by the same
 * share (`modelShare`), so between them every pixel is drawn by exactly one of the two.
 */
export function impostorFade(distance: number, from: number, width: number): number {
  if (width <= 0) return distance >= from ? 1 : 0;
  return Math.min(1, Math.max(0, (distance - from) / width));
}

/**
 * The screen-door noise both sides of a crossfade test (interleaved gradient noise), from 0 to
 * 1 per pixel. The shader computes it from `gl_FragCoord.xy`, the pixel's center.
 */
export function ditherNoise(x: number, y: number): number {
  const fract = (value: number) => value - Math.floor(value);
  return fract(52.9829189 * fract(0.06711056 * x + 0.00583715 * y));
}

/**
 * How a copy shows at `distance`: its screen door share (`door`, 1 draws every pixel the
 * cutout keeps) and its size (`grow`, 1 at full size). A positive `width` crossfades through the
 * door; a negative one grows the copy in over `-width` meters at full door instead, for trees
 * that appear against open ground (`fullerForest`). Before its band starts a copy draws nothing.
 */
export function impostorReveal(
  distance: number,
  from: number,
  width: number,
): { readonly door: number; readonly grow: number } {
  const fade = impostorFade(distance, from, Math.abs(width));
  if (fade <= 0) return { door: 0, grow: 0 };
  return width < 0 ? { door: 1, grow: fade } : { door: fade, grow: 1 };
}

/** True when the impostor draws a pixel of noise `noise` at fade `fade`. */
export function impostorDraws(noise: number, fade: number): boolean {
  return noise < fade;
}

/** True when the model's level draws it: exactly the pixels the impostor leaves. */
export function modelDraws(noise: number, fade: number): boolean {
  return noise >= fade;
}

// Placement.

/** Floats per copy: one 4x4 matrix, its spare row carrying the fade and the sway phase. */
export const IMPOSTOR_FLOATS = 16;

/**
 * Writes the matrix of one far tree at `offset`: the model at `(x, y, z)` turned by `heading`
 * about +Y and scaled by `scale`, as `InstanceBatch.push` places the near levels, so the
 * picture stands where the model stands with its trunk base on the same spot. The fourth row,
 * unused by an affine matrix, carries the fade-in start and width in meters (a negative width
 * grows the tree in, `impostorReveal`) and the sway phase; the impostor's shader rebuilds the
 * matrix without it.
 */
export function writeImpostorInstance(
  target: Float32Array,
  offset: number,
  x: number,
  y: number,
  z: number,
  heading: number,
  scale: number,
  fadeFrom: number,
  fadeWidth: number,
  phase: number,
): void {
  const sin = Math.sin(heading);
  const cos = Math.cos(heading);
  target[offset] = cos * scale;
  target[offset + 1] = 0;
  target[offset + 2] = -sin * scale;
  target[offset + 3] = fadeFrom;
  target[offset + 4] = 0;
  target[offset + 5] = scale;
  target[offset + 6] = 0;
  target[offset + 7] = fadeWidth;
  target[offset + 8] = sin * scale;
  target[offset + 9] = 0;
  target[offset + 10] = cos * scale;
  target[offset + 11] = phase;
  target[offset + 12] = x;
  target[offset + 13] = y;
  target[offset + 14] = z;
  target[offset + 15] = 1;
}

/** A point of the model's frame through the matrix of a copy (without its spare row). */
export function placeInstance(matrix: Float32Array, offset: number, point: Vec3): Vec3 {
  const m = (index: number) => matrix[offset + index] ?? 0;
  return [
    m(0) * point[0] + m(4) * point[1] + m(8) * point[2] + m(12),
    m(1) * point[0] + m(5) * point[1] + m(9) * point[2] + m(13),
    m(2) * point[0] + m(6) * point[1] + m(10) * point[2] + m(14),
  ];
}
