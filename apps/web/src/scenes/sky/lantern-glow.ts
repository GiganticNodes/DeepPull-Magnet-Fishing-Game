import {
  roadsidePieces,
  townLampPieces,
  type LotPiece,
} from '../../systems/placement/roadside-lots.ts';

/**
 * The lantern of the ornate street lamp (`lamp-post`, Town's lamps) and the shell that makes it
 * glow at night. Pure.
 *
 * The model's eight panes are one baked texture set with the rest of the lamp, so the night
 * glow is a thin shell laid just outside them, drawn additively: by day it adds nothing and the
 * model shows as baked; from dusk its emissive rises with the other lamps' glass
 * (`NightLights`). The measures are the asset script's
 * (`assets-src/asset for game/vegetation-and-props/street-lamp-post/street-lamp-post.py`): the
 * lantern's axis 105.5 px along the arm (+X), the panes from 319 to 358 px up, each 1 px inside
 * the octagon whose apothem grows from 22 px at 316 px to 30.5 px at 361 px, at 4 m per 461 px.
 */

const PX = 4 / 461;
const BODY_Z = [316, 361] as const;
const BODY_APOTHEM = [22, 30.5] as const;
const PANE_Z = [319, 358] as const;

/** The octagon's apothem over its vertex radius. */
const OCTAGON = Math.cos(Math.PI / 8);
/** The shell stands this far outside the panes, inside the frame's corner posts. */
const SHELL_OUTSIDE_METERS = 0.004;
/** The shell stops this far inside the panes' top and bottom edges. */
const SHELL_INSET_PX = 0.5;

/** The lantern's axis along the arm, in meters from the post. */
export const LANTERN_REACH_METERS = 105.5 * PX;
/** Height of the lantern's middle over the lamp's base, in meters. */
export const LANTERN_HEIGHT_METERS = ((PANE_Z[0] + PANE_Z[1]) / 2) * PX;

/** The apothem of a pane at a height of the lantern, in px. */
function paneApothem(zPx: number): number {
  const along = (zPx - BODY_Z[0]) / (BODY_Z[1] - BODY_Z[0]);
  return BODY_APOTHEM[0] + (BODY_APOTHEM[1] - BODY_APOTHEM[0]) * along - 1;
}

/** Positions, flat normals, and indices of a mesh, in the lamp's frame. */
export interface ShellArrays {
  readonly positions: Float32Array;
  readonly normals: Float32Array;
  readonly indices: Uint16Array;
}

/**
 * The glow shell, in the lamp's frame (its arm along +X, up +Y): the eight sides of the
 * lantern's octagonal frustum, each facing out, a face toward the arm's end and one toward the
 * post as on the model, without top or bottom (the lantern's roof and base close it).
 */
export function lanternShell(): ShellArrays {
  const low = PANE_Z[0] + SHELL_INSET_PX;
  const high = PANE_Z[1] - SHELL_INSET_PX;
  const rings = [low, high].map((zPx) => ({
    y: zPx * PX,
    radius: (paneApothem(zPx) * PX + SHELL_OUTSIDE_METERS) / OCTAGON,
  }));
  const positions: number[] = [];
  const normals: number[] = [];
  const indices: number[] = [];
  for (let side = 0; side < 8; side += 1) {
    // The model's faces are centered on multiples of 45 degrees from +X (a mirror of its
    // frame, which is symmetric across the arm), the corners half a step either way.
    const middle = (side * Math.PI) / 4;
    const corners = [middle - Math.PI / 8, middle + Math.PI / 8];
    const base = positions.length / 3;
    for (const ring of rings) {
      for (const angle of corners) {
        positions.push(
          LANTERN_REACH_METERS + Math.cos(angle) * ring.radius,
          ring.y,
          -Math.sin(angle) * ring.radius,
        );
      }
    }
    // The side leans out as the lantern widens upward: its normal tilts down by that slope.
    const [bottom, top] = rings;
    const run = ((top?.radius ?? 0) - (bottom?.radius ?? 0)) * OCTAGON;
    const rise = (top?.y ?? 0) - (bottom?.y ?? 0);
    const length = Math.hypot(run, rise);
    const out = rise / length;
    const down = -run / length;
    for (let corner = 0; corner < 4; corner += 1) {
      normals.push(Math.cos(middle) * out, down, -Math.sin(middle) * out);
    }
    // Bottom corners 0 and 1, top corners 2 and 3 above them: wound to face out.
    indices.push(base, base + 1, base + 3, base, base + 3, base + 2);
  }
  return {
    positions: new Float32Array(positions),
    normals: new Float32Array(normals),
    indices: new Uint16Array(indices),
  };
}

let ornate: readonly LotPiece[] | undefined;

/** Every ornate street lamp: Town's own and those of the lots on Town's streets. */
export function ornateLamps(): readonly LotPiece[] {
  ornate ??= [
    ...townLampPieces(),
    ...roadsidePieces().filter((piece) => piece.model === 'lamp-post'),
  ];
  return ornate;
}

/** Where the middle of an ornate lamp's lantern is, in the world. */
export function lanternOf(lamp: LotPiece): { x: number; y: number; z: number } {
  // The model's +X turned by the heading, a turn about +Y.
  const reach = LANTERN_REACH_METERS * lamp.scale;
  return {
    x: lamp.x + Math.cos(lamp.heading) * reach,
    y: lamp.y + LANTERN_HEIGHT_METERS * lamp.scale,
    z: lamp.z - Math.sin(lamp.heading) * reach,
  };
}
