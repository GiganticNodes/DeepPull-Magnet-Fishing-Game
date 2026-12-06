import { CELL_METERS } from '../terrain/chunks.ts';
import { groundHeight } from '../terrain/ground.ts';
import { buildChannelGround, stripStart, type ChannelStrip } from './channel-mesh.ts';
import { CHANNEL_TAPER_METERS, type ChannelWater } from './channel-water.ts';
import { frameToWorld, worldToFrame, type LocationFrame } from './location-data.ts';

/**
 * The solid ground of the channels of the region (the creek, and the City River beyond its
 * location's disc): the triangles the walk, the swimmer, and the vehicles meet there.
 *
 * Over a channel the region's heightfield is only a stand in (flat at the banks' height, over
 * the water too), so the walk and the vehicles leave it out there (`walkFilter`,
 * `vehicleLeavesTerrain`). Before this module nothing took its place: the channel strip was
 * drawn but had no collider, so a vehicle driven onto the City River's banks or into the creek
 * fell through the world until the fall check sent it back to where it was parked (bug 109).
 *
 * The collider is the drawn strip itself (`buildChannelGround`, the same cross sections, rows,
 * and taper as `scenes/world/Channels.tsx`), plus an apron: the drawn terrain's own triangles
 * (its 4 m cells, split as `drawnGroundHeight` reads them), cut to `CHANNEL_APRON_METERS` past
 * both banks and past the far end of the channel. A vehicle leaves the heightfield out as soon
 * as any part of it reaches over the channel, so its other wheels stand on the apron, exactly on
 * the terrain that is drawn, up to a vehicle's length away from the bank. The apron starts on a
 * location's disc, where the location's own ground holds everything. Pure; presentation only.
 */

/** Meters between two rows of a channel strip, drawn and solid alike. */
export const CHANNEL_STRIP_STEP_METERS = 6;
/** How far the apron reaches past the banks and the end of a channel, in meters. */
export const CHANNEL_APRON_METERS = 10;
/** How far the apron reaches back over the drawn strip, so no crack opens between the two. */
const APRON_OVERLAP_METERS = 0.5;
/** Near a disc the apron follows the circle in slices this wide along `toward`, in meters. */
const DISC_SLICE_METERS = 0.5;

/** The triangles of a fixed collider: xyz floats, three indices a triangle. */
export interface ChannelCollider {
  readonly vertices: Float32Array;
  readonly indices: Uint32Array;
}

/** What the solid ground of a channel depends on: its corridor, cross sections, and start. */
export type ChannelShape = Pick<ChannelWater, 'corridor' | 'left' | 'right' | 'innerRadius'>;

/** The ground strips of a channel, one per side of its corridor's origin, as they are drawn. */
export function channelStrips(channel: ChannelShape): readonly ChannelStrip[] {
  const frame: LocationFrame = {
    origin: channel.corridor.origin,
    heading: channel.corridor.heading,
  };
  const strip = (side: 1 | -1): ChannelStrip => ({
    frame,
    section: side < 0 ? channel.left : channel.right,
    side,
    innerRadius: channel.innerRadius,
    length: channel.corridor.halfLength,
    step: CHANNEL_STRIP_STEP_METERS,
    taper: CHANNEL_TAPER_METERS,
  });
  return [strip(-1), strip(1)];
}

/** A vertex while it is clipped: world position and height, and its place in the strip. */
interface ClipVertex {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  /** Meters along the strip's side of the corridor (`across` times the strip's side). */
  readonly along: number;
  readonly toward: number;
}

/** A rectangle of a strip: `along` and `toward` ranges. */
interface StripRect {
  readonly along: readonly [number, number];
  readonly toward: readonly [number, number];
}

function lerpVertex(a: ClipVertex, b: ClipVertex, share: number): ClipVertex {
  return {
    x: a.x + (b.x - a.x) * share,
    y: a.y + (b.y - a.y) * share,
    z: a.z + (b.z - a.z) * share,
    along: a.along + (b.along - a.along) * share,
    toward: a.toward + (b.toward - a.toward) * share,
  };
}

/** The part of a convex polygon where `inside` (a signed distance, kept where >= 0) holds. */
function clipBy(polygon: readonly ClipVertex[], inside: (v: ClipVertex) => number): ClipVertex[] {
  const kept: ClipVertex[] = [];
  for (let index = 0; index < polygon.length; index += 1) {
    const a = polygon[index];
    const b = polygon[(index + 1) % polygon.length];
    if (a === undefined || b === undefined) continue;
    const da = inside(a);
    const db = inside(b);
    if (da >= 0) kept.push(a);
    if (da >= 0 !== db >= 0) kept.push(lerpVertex(a, b, da / (da - db)));
  }
  return kept;
}

/** Adds a triangle facing up (any winding is turned so its normal has a positive height). */
function pushTriangle(out: number[], a: ClipVertex, b: ClipVertex, c: ClipVertex): void {
  const ux = b.x - a.x;
  const uz = b.z - a.z;
  const vx = c.x - a.x;
  const vz = c.z - a.z;
  const up = uz * vx - ux * vz;
  const [second, third] = up < 0 ? [c, b] : [b, c];
  out.push(a.x, a.y, a.z, second.x, second.y, second.z, third.x, third.y, third.z);
}

/**
 * The drawn terrain's triangles over a rectangle of a strip, cut exactly to it: each cell of the
 * terrain's grid is split as the terrain mesh splits it, and a cut along a straight line keeps
 * every point on the plane of its triangle, so the apron and the drawn terrain are one surface.
 */
function pushTerrainRect(
  out: number[],
  strip: ChannelStrip,
  rect: StripRect,
  corner: (x: number, z: number) => number,
): void {
  const [a0, a1] = rect.along;
  const [t0, t1] = rect.toward;
  if (a1 - a0 <= 1e-6 || t1 - t0 <= 1e-6) return;
  const world = (along: number, toward: number) =>
    frameToWorld(strip.frame, along * strip.side, toward);
  const corners = [world(a0, t0), world(a1, t0), world(a0, t1), world(a1, t1)];
  const minI = Math.floor(Math.min(...corners.map((point) => point.x)) / CELL_METERS);
  const maxI = Math.floor(Math.max(...corners.map((point) => point.x)) / CELL_METERS);
  const minJ = Math.floor(Math.min(...corners.map((point) => point.z)) / CELL_METERS);
  const maxJ = Math.floor(Math.max(...corners.map((point) => point.z)) / CELL_METERS);
  const reach = CELL_METERS * Math.SQRT1_2;
  const vertex = (i: number, j: number): ClipVertex => {
    const x = i * CELL_METERS;
    const z = j * CELL_METERS;
    const { across, toward } = worldToFrame(strip.frame, x, z);
    return { x, y: corner(x, z), z, along: across * strip.side, toward };
  };
  const sides: readonly ((v: ClipVertex) => number)[] = [
    (v) => v.along - a0,
    (v) => a1 - v.along,
    (v) => v.toward - t0,
    (v) => t1 - v.toward,
  ];
  for (let i = minI; i <= maxI; i += 1) {
    for (let j = minJ; j <= maxJ; j += 1) {
      // Cells whose middle lies farther from the rectangle than their half diagonal miss it.
      const middle = worldToFrame(strip.frame, (i + 0.5) * CELL_METERS, (j + 0.5) * CELL_METERS);
      const along = middle.across * strip.side;
      if (along < a0 - reach || along > a1 + reach) continue;
      if (middle.toward < t0 - reach || middle.toward > t1 + reach) continue;
      const c00 = vertex(i, j);
      const c10 = vertex(i + 1, j);
      const c01 = vertex(i, j + 1);
      const c11 = vertex(i + 1, j + 1);
      // Split from the corner at larger x and smaller z to the one at smaller x and larger z.
      for (const triangle of [
        [c00, c10, c01],
        [c11, c01, c10],
      ]) {
        let polygon: ClipVertex[] = triangle;
        for (const side of sides) {
          polygon = clipBy(polygon, side);
          if (polygon.length < 3) break;
        }
        const first = polygon[0];
        if (polygon.length < 3 || first === undefined) continue;
        for (let index = 1; index + 1 < polygon.length; index += 1) {
          const b = polygon[index];
          const c = polygon[index + 1];
          if (b !== undefined && c !== undefined) pushTriangle(out, first, b, c);
        }
      }
    }
  }
}

/**
 * A band of the apron beside a bank, over `toward` from `t0` to `t1`, from where it leaves the
 * location's disc out past the end of the channel. Near the disc the band follows the circle
 * in slices of `DISC_SLICE_METERS`, each starting where the nearer of its two edges leaves it,
 * so the band meets the location's ground with no gap (overlapping it by a few centimeters).
 */
function pushBand(
  out: number[],
  strip: ChannelStrip,
  t0: number,
  t1: number,
  corner: (x: number, z: number) => number,
): void {
  const end = strip.length + CHANNEL_APRON_METERS;
  const start = (toward: number) => stripStart(strip.innerRadius, toward);
  // The circle is farthest out at toward 0.
  const farthest = Math.max(start(t0), start(t1), t0 < 0 && t1 > 0 ? start(0) : 0);
  // Without a disc the two sides of the corridor meet at its origin: they overlap there.
  const from = farthest > 0 ? farthest : -APRON_OVERLAP_METERS;
  pushTerrainRect(out, strip, { along: [from, end], toward: [t0, t1] }, corner);
  if (farthest <= 0) return;
  const slices = Math.ceil((t1 - t0) / DISC_SLICE_METERS);
  for (let slice = 0; slice < slices; slice += 1) {
    const low = t0 + ((t1 - t0) * slice) / slices;
    const high = t0 + ((t1 - t0) * (slice + 1)) / slices;
    const nearest = Math.min(start(low), start(high));
    pushTerrainRect(out, strip, { along: [nearest, farthest], toward: [low, high] }, corner);
  }
}

/** The apron of one strip: beside both banks, and across the far end of the channel. */
function pushApron(
  out: number[],
  strip: ChannelStrip,
  corner: (x: number, z: number) => number,
): void {
  const first = strip.section[0];
  const last = strip.section[strip.section.length - 1];
  if (first === undefined || last === undefined) return;
  pushBand(out, strip, first[0] - CHANNEL_APRON_METERS, first[0] + APRON_OVERLAP_METERS, corner);
  pushBand(out, strip, last[0] - APRON_OVERLAP_METERS, last[0] + CHANNEL_APRON_METERS, corner);
  const end = strip.length + CHANNEL_APRON_METERS;
  pushTerrainRect(
    out,
    strip,
    { along: [strip.length - APRON_OVERLAP_METERS, end], toward: [first[0], last[0]] },
    corner,
  );
}

/**
 * The fixed collider of a channel: its drawn ground, and the apron around it on the terrain.
 *
 * @param corner The terrain's height at a corner of its grid (`groundHeight`, which the terrain
 *   chunks draw and collide with); tests pass their own.
 */
export function buildChannelCollider(
  channel: ChannelShape,
  corner: (x: number, z: number) => number = groundHeight,
): ChannelCollider {
  const positions: number[] = [];
  for (const strip of channelStrips(channel)) {
    for (const value of buildChannelGround(strip).positions) positions.push(value);
    pushApron(positions, strip, corner);
  }
  const vertices = Float32Array.from(positions);
  const indices = new Uint32Array(vertices.length / 3);
  for (let index = 0; index < indices.length; index += 1) indices[index] = index;
  return { vertices, indices };
}
