import { mergeParts, type Part } from '../town/kit.ts';
import { PAVING_KINDS, pavingBand, type PavingKind } from './paving-look.ts';

/**
 * The drawn top of the paved ground (bug 112): Town's square and its paths, the lots' slabs.
 * Each piece is its outline as the kit part lays it (same corners, same height, so the ground
 * layers and the ground kinds keep their numbers), drawn as one face up: an edge band around
 * the outline and the inside. The vertex color carries what the material needs instead of a
 * color (`paving-material.ts`):
 *
 * - red: a seed of the piece in [0, 1), for its own tone;
 * - green: how far into the piece a point lies, as a share of its edge band: 0 on an edge that
 *   meets the grass, 1 at the inner end of the band and inside. An edge that meets a road or
 *   other paving reads 1 already at the outline, so it keeps a clean edge there;
 * - blue and alpha: the point in the piece's own frame, meters across (to its right) and along
 *   its heading, for the joints, kerb stones, and tire tracks that follow the piece.
 *
 * Unindexed triangles with normals, so the arrays are a mesh (`MeshEntity`) and the ground layer
 * checks read them as they read the kit's merged parts. Pure.
 */

/** A point on the ground plane, meters. */
export type GroundPoint = readonly [x: number, z: number];

export interface PavingPiece {
  readonly kind: PavingKind;
  /** The corners of the top, a convex outline, in any winding. */
  readonly outline: readonly GroundPoint[];
  /** Height of the top above the region's zero, meters. */
  readonly top: number;
  /** The origin of the piece's own frame and the way its length runs (`forwardOf`: sin, cos). */
  readonly x: number;
  readonly z: number;
  readonly heading: number;
}

/** Arrays of a drawn paving mesh, the shape of the kit's merged parts. */
export interface PavingMesh {
  readonly positions: Float32Array;
  readonly normals: Float32Array;
  /** Four floats per vertex: seed, edge share, across, along (see the module comment). */
  readonly colors: Float32Array;
  readonly vertexCount: number;
}

/** Whether the ground just outside a piece at a point is open ground the edge may fray into. */
export type EdgeExposure = (x: number, z: number) => boolean;

/** How far outside an edge the exposure is asked, meters. */
export const EXPOSURE_PROBE = 0.3;
/** Spacing of the exposure samples along an edge, meters. */
export const EXPOSURE_STEP = 0.5;

/** The top of a kit part laid as paving (a flat box or cylinder) as a piece of `kind`. */
export function pavingPieceOfPart(part: Part, kind: PavingKind): PavingPiece {
  const { positions } = mergeParts([part]);
  let top = -Infinity;
  for (let at = 1; at < positions.length; at += 3) top = Math.max(top, positions[at] ?? 0);
  const corners: GroundPoint[] = [];
  const seen = new Set<string>();
  for (let at = 0; at + 2 < positions.length; at += 3) {
    if (Math.abs((positions[at + 1] ?? 0) - top) > 1e-6) continue;
    const point: GroundPoint = [positions[at] ?? 0, positions[at + 2] ?? 0];
    const key = `${point[0].toFixed(5)},${point[1].toFixed(5)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    corners.push(point);
  }
  return {
    kind,
    outline: convexHull(corners),
    top,
    x: part.at[0],
    z: part.at[2],
    heading: part.turn ?? 0,
  };
}

function cross(o: GroundPoint, a: GroundPoint, b: GroundPoint): number {
  return (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
}

/** The convex hull of points, counter-clockwise in (x, z), without collinear points. */
export function convexHull(points: readonly GroundPoint[]): GroundPoint[] {
  const sorted = [...points].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  if (sorted.length < 3) return sorted;
  const lower: GroundPoint[] = [];
  for (const point of sorted) {
    while (lower.length >= 2 && cross(lower.at(-2) ?? point, lower.at(-1) ?? point, point) <= 1e-9)
      lower.pop();
    lower.push(point);
  }
  const upper: GroundPoint[] = [];
  for (const point of [...sorted].reverse()) {
    while (upper.length >= 2 && cross(upper.at(-2) ?? point, upper.at(-1) ?? point, point) <= 1e-9)
      upper.pop();
    upper.push(point);
  }
  return [...lower.slice(0, -1), ...upper.slice(0, -1)];
}

/** The signed area of an outline in (x, z): positive when counter-clockwise. */
function signedArea(outline: readonly GroundPoint[]): number {
  let area = 0;
  for (let i = 0; i < outline.length; i += 1) {
    const a = outline[i] ?? [0, 0];
    const b = outline[(i + 1) % outline.length] ?? [0, 0];
    area += a[0] * b[1] - b[0] * a[1];
  }
  return area / 2;
}

/** The narrowest width of a convex outline: its least extent across any of its edges. */
export function outlineWidth(outline: readonly GroundPoint[]): number {
  let least = Infinity;
  for (let i = 0; i < outline.length; i += 1) {
    const a = outline[i] ?? [0, 0];
    const b = outline[(i + 1) % outline.length] ?? [0, 0];
    const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (length === 0) continue;
    let far = 0;
    for (const point of outline) far = Math.max(far, Math.abs(cross(a, b, point)) / length);
    least = Math.min(least, far);
  }
  return Number.isFinite(least) ? least : 0;
}

/**
 * The outline moved inward by `distance` (every edge parallel to its own), counter-clockwise.
 * The outline must be counter-clockwise and wider than twice the distance.
 */
export function insetOutline(outline: readonly GroundPoint[], distance: number): GroundPoint[] {
  const count = outline.length;
  const inward = (i: number): GroundPoint => {
    const a = outline[i % count] ?? [0, 0];
    const b = outline[(i + 1) % count] ?? [0, 0];
    const length = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    // Counter-clockwise in (x, z): the inside lies to the left of each edge.
    return [-(b[1] - a[1]) / length, (b[0] - a[0]) / length];
  };
  return outline.map((point, i) => {
    const before = inward(i + count - 1);
    const after = inward(i);
    const sum: GroundPoint = [before[0] + after[0], before[1] + after[1]];
    const dot = before[0] * after[0] + before[1] * after[1];
    const scale = distance / (1 + dot);
    return [point[0] + sum[0] * scale, point[1] + sum[1] * scale];
  });
}

/** A seed in [0, 1) from a piece's place. */
function seedOf(piece: PavingPiece): number {
  const value = Math.sin(piece.x * 12.9898 + piece.z * 78.233) * 43758.5453;
  return value - Math.floor(value);
}

/** One edge band split where its exposure changes: the share along the edge and the edge value. */
interface EdgeStop {
  readonly t: number;
  /** The edge share at the outline: 0 where it meets open ground, 1 elsewhere. */
  readonly edge: number;
}

/**
 * Where an edge from `a` to `b` meets open ground, as stops along it: the two ends and every
 * sample next to a change, so a stretch of one exposure is one quad and a change ramps over one
 * sample step.
 */
export function edgeStops(
  a: GroundPoint,
  b: GroundPoint,
  outward: GroundPoint,
  exposed: EdgeExposure,
): EdgeStop[] {
  const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
  const samples = Math.max(1, Math.ceil(length / EXPOSURE_STEP));
  const values: number[] = [];
  for (let i = 0; i <= samples; i += 1) {
    // The ends are asked just inside the edge, off the corner.
    const t = Math.min(1 - 0.02, Math.max(0.02, i / samples));
    const x = a[0] + (b[0] - a[0]) * t + outward[0] * EXPOSURE_PROBE;
    const z = a[1] + (b[1] - a[1]) * t + outward[1] * EXPOSURE_PROBE;
    values.push(exposed(x, z) ? 0 : 1);
  }
  const stops: EdgeStop[] = [];
  for (let i = 0; i <= samples; i += 1) {
    const value = values[i] ?? 1;
    const changes = i === 0 || i === samples || values[i - 1] !== value || values[i + 1] !== value;
    if (changes) stops.push({ t: i / samples, edge: value });
  }
  return stops;
}

class MeshWriter {
  readonly positions: number[] = [];
  readonly colors: number[] = [];
  private readonly piece: PavingPiece;
  private readonly seed: number;

  constructor(piece: PavingPiece, seed: number) {
    this.piece = piece;
    this.seed = seed;
  }

  /** The piece's own frame at a point: across (to the right of the heading) and along. */
  vertex(point: GroundPoint, edge: number): void {
    const { piece } = this;
    const rx = point[0] - piece.x;
    const rz = point[1] - piece.z;
    const sin = Math.sin(piece.heading);
    const cos = Math.cos(piece.heading);
    this.positions.push(point[0], piece.top, point[1]);
    this.colors.push(this.seed, edge, rx * cos - rz * sin, rx * sin + rz * cos);
  }

  /** A triangle facing up, whichever way its corners come. */
  triangle(
    a: readonly [GroundPoint, number],
    b: readonly [GroundPoint, number],
    c: readonly [GroundPoint, number],
  ): void {
    const up = cross(a[0], b[0], c[0]) < 0;
    // In (x, z) seen from above (+Y), clockwise corners face up for a right-handed mesh.
    const [first, second, third] = up ? [a, b, c] : [a, c, b];
    this.vertex(first[0], first[1]);
    this.vertex(second[0], second[1]);
    this.vertex(third[0], third[1]);
  }
}

function lerp(a: GroundPoint, b: GroundPoint, t: number): GroundPoint {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
}

/** Writes one piece: its edge band, quad by quad, and its inside as a fan around its middle. */
function writePiece(writer: MeshWriter, piece: PavingPiece, exposed: EdgeExposure): void {
  const area = signedArea(piece.outline);
  const outline = area < 0 ? [...piece.outline].reverse() : [...piece.outline];
  if (outline.length < 3) return;
  const band = pavingBand(piece.kind, outlineWidth(outline));
  const inner = band > 0 ? insetOutline(outline, band) : outline;
  const ring: GroundPoint[] = [];
  for (let i = 0; i < outline.length; i += 1) {
    const a = outline[i] ?? [0, 0];
    const b = outline[(i + 1) % outline.length] ?? [0, 0];
    const ia = inner[i] ?? a;
    const ib = inner[(i + 1) % inner.length] ?? b;
    const length = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    const outward: GroundPoint = [(b[1] - a[1]) / length, -(b[0] - a[0]) / length];
    const stops = band > 0 ? edgeStops(a, b, outward, exposed) : [];
    for (let s = 0; s + 1 < stops.length; s += 1) {
      const from = stops[s];
      const to = stops[s + 1];
      if (from === undefined || to === undefined) continue;
      const outerFrom = lerp(a, b, from.t);
      const outerTo = lerp(a, b, to.t);
      const innerFrom = lerp(ia, ib, from.t);
      const innerTo = lerp(ia, ib, to.t);
      writer.triangle([outerFrom, from.edge], [outerTo, to.edge], [innerTo, 1]);
      writer.triangle([outerFrom, from.edge], [innerTo, 1], [innerFrom, 1]);
      ring.push(innerFrom);
    }
    if (band === 0) ring.push(a);
  }
  // The inside: a fan around the middle over every corner of the band's inner edge, so the
  // band and the inside share each vertex and no hairline opens between them.
  let mx = 0;
  let mz = 0;
  for (const point of ring) {
    mx += point[0];
    mz += point[1];
  }
  const middle: GroundPoint = [mx / ring.length, mz / ring.length];
  for (let i = 0; i < ring.length; i += 1) {
    const a = ring[i] ?? middle;
    const b = ring[(i + 1) % ring.length] ?? middle;
    if (Math.abs(cross(middle, a, b)) < 1e-9) continue;
    writer.triangle([middle, 1], [a, 1], [b, 1]);
  }
}

/** The drawn top of some pieces (any kinds) as one mesh. */
export function buildPavingMesh(pieces: readonly PavingPiece[], exposed: EdgeExposure): PavingMesh {
  const positions: number[] = [];
  const colors: number[] = [];
  for (const piece of pieces) {
    const writer = new MeshWriter(piece, seedOf(piece));
    writePiece(writer, piece, exposed);
    for (const value of writer.positions) positions.push(value);
    for (const value of writer.colors) colors.push(value);
  }
  const vertexCount = positions.length / 3;
  const normals = new Float32Array(vertexCount * 3);
  for (let vertex = 0; vertex < vertexCount; vertex += 1) normals[vertex * 3 + 1] = 1;
  return {
    positions: Float32Array.from(positions),
    normals,
    colors: Float32Array.from(colors),
    vertexCount,
  };
}

/** One mesh per kind that has pieces, in the order of `PAVING_KINDS`: one draw call each. */
export function buildPavingMeshes(
  pieces: readonly PavingPiece[],
  exposed: EdgeExposure,
): ReadonlyMap<PavingKind, PavingMesh> {
  const meshes = new Map<PavingKind, PavingMesh>();
  for (const kind of PAVING_KINDS) {
    const ofKind = pieces.filter((piece) => piece.kind === kind);
    if (ofKind.length > 0) meshes.set(kind, buildPavingMesh(ofKind, exposed));
  }
  return meshes;
}
