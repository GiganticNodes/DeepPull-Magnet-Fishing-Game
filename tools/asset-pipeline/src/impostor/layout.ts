/**
 * The view layout of an impostor (the far trees and buildings, `apps/web/src/scenes/world/
 * impostor/`): the model is drawn from a ring of directions around its vertical axis at a few
 * elevations, each view an orthographic picture of the model's bounding sphere, and the pictures
 * sit in one atlas: a column per azimuth, a row per elevation, the lowest elevation on top.
 *
 * The game reads this layout from the JSON the bake writes and repeats the same math in its
 * shader; `apps/web/src/scenes/world/impostor/impostor-views.ts` mirrors these functions and its
 * tests pin the same numbers as the tests here, so the two never drift apart.
 *
 * Conventions, in the model's own frame (glTF: +Y up):
 * - Azimuth `a` of `azimuths` looks from the direction at angle `2 pi a / azimuths` from +Z
 *   toward +X; an elevation lifts the eye above the horizon by that angle.
 * - `toward` points from the sphere's center to the eye; `right` is horizontal, to the eye's
 *   right; `up` completes the frame (`up = toward x right`).
 * - In a frame, `u` runs along `right` from 0 to 1 and `v` runs down the picture from 0 at the
 *   top, as the rows of the image and of the texture are stored.
 */

export type Vec3 = readonly [number, number, number];

export interface ViewLayout {
  /** Views around the vertical axis. */
  readonly azimuths: number;
  /** Elevations of the rows in degrees, lowest first, from 0 up. */
  readonly elevations: readonly number[];
  /** Side of one view in the atlas, in pixels. */
  readonly frame: number;
}

/** The views every tree impostor is baked with. */
export const TREE_VIEW_LAYOUT: ViewLayout = {
  azimuths: 12,
  elevations: [0, 25, 50],
  frame: 256,
};

/**
 * The views every building impostor is baked with (houses, Town's buildings, the landmarks):
 * buildings never turn and are seen from the ground or a hill, so 16 views around (22.5 degrees
 * apart, enough for facades that differ on every side) at the horizon and two raised rings. The
 * game swaps a building for its impostor from 2.4 times the first LOD distance (120 m on
 * medium), where a 128 texel view of a house's sphere (7 to 10 texels per meter) matches the
 * screen's own density on a 1080 pixel high view. The atlas is 2048 x 384 texels.
 */
export const BUILDING_VIEW_LAYOUT: ViewLayout = {
  azimuths: 16,
  elevations: [0, 20, 40],
  frame: 128,
};

/** The groups of the web manifest whose impostors use the building views. */
const BUILDING_GROUPS: ReadonlySet<string> = new Set(['town', 'landmarks']);

/**
 * The views a slot's impostor is baked with: the building views for a slot of the manifest's
 * `town` or `landmarks` group, the tree views for every other one.
 */
export function impostorLayoutOf(
  slot: string,
  namedModels: ReadonlyMap<string, readonly string[]>,
): ViewLayout {
  for (const [group, ids] of namedModels) {
    if (ids.includes(slot))
      return BUILDING_GROUPS.has(group) ? BUILDING_VIEW_LAYOUT : TREE_VIEW_LAYOUT;
  }
  return TREE_VIEW_LAYOUT;
}

export interface ViewBasis {
  readonly toward: Vec3;
  readonly right: Vec3;
  readonly up: Vec3;
}

const DEGREES = Math.PI / 180;

/** The basis of a view from azimuth angle `theta` and elevation angle `phi`, in radians. */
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

/** The basis of one baked view of a layout. */
export function frameBasis(layout: ViewLayout, azimuth: number, row: number): ViewBasis {
  const elevation = layout.elevations[row];
  if (elevation === undefined) throw new RangeError(`The layout has no row ${row}.`);
  return viewBasis((2 * Math.PI * azimuth) / layout.azimuths, elevation * DEGREES);
}

/** Atlas size in pixels: a column per azimuth, a row per elevation. */
export function atlasSize(layout: ViewLayout): { readonly width: number; readonly height: number } {
  return { width: layout.azimuths * layout.frame, height: layout.elevations.length * layout.frame };
}

function dot(a: Vec3, b: Vec3): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

/**
 * Where a point of the model lands in a view: `u` and `v` in the frame (0 to 1 across the
 * sphere's picture) and its depth toward the eye, all relative to the sphere of `center` and
 * `radius`.
 */
export function projectToView(
  point: Vec3,
  basis: ViewBasis,
  center: Vec3,
  radius: number,
): { readonly u: number; readonly v: number; readonly depth: number } {
  const offset: Vec3 = [point[0] - center[0], point[1] - center[1], point[2] - center[2]];
  return {
    u: 0.5 + (0.5 * dot(offset, basis.right)) / radius,
    v: 0.5 - (0.5 * dot(offset, basis.up)) / radius,
    depth: dot(offset, basis.toward),
  };
}
