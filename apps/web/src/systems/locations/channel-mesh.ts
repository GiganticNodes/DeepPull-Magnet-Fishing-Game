import { frameToWorld, type LocationFrame, type SectionPoint } from './location-data.ts';

/**
 * The ground and the water of a channel beyond a location (the City River past its area, the
 * creek past Bridge Creek), as plain arrays for one `BufferGeometry`: a strip that copies the
 * location's cross section along the `across` axis of its frame. The strip starts exactly where
 * each line of the cross section leaves the location's disc, and its first row follows that
 * circle in steps of at most `ARC_STEP_METERS`, so it meets the location ground on the circle
 * and never reaches into the disc, where the location draws its own ground and water. Over its
 * last meters it rises to the level of its banks, so its end reads as the place where the
 * channel fades into the land. Pure.
 */

export interface ChannelStrip {
  /** The frame whose `across` axis the channel follows. */
  readonly frame: LocationFrame;
  /** The ground from one bank to the other, `toward` never decreasing. */
  readonly section: readonly SectionPoint[];
  /** Which way along `across` the strip runs from the frame origin. */
  readonly side: 1 | -1;
  /** The strip starts on this circle around the origin; 0 starts it at `across` 0. */
  readonly innerRadius: number;
  /** Where the strip ends, in meters along `across` from the origin. */
  readonly length: number;
  /** Meters between two rows of the strip. */
  readonly step: number;
  /** Over this many meters before its end the channel rises to the level of its banks. */
  readonly taper: number;
}

export interface StripMesh {
  /** Triangles, three vertices each, in world coordinates. */
  readonly positions: Float32Array;
  /** One flat normal per triangle, on its three vertices. */
  readonly normals: Float32Array;
  /** The segment of the cross section each vertex belongs to, for coloring. */
  readonly segments: Uint16Array;
}

/** The first row of a strip follows the disc's circle in steps no longer than this. */
export const ARC_STEP_METERS = 1;

function smoothstep(edge0: number, edge1: number, value: number): number {
  const t = Math.min(Math.max((value - edge0) / (edge1 - edge0), 0), 1);
  return t * t * (3 - 2 * t);
}

/** Where a line of the cross section at `toward` leaves the disc, along `across`. */
export function stripStart(innerRadius: number, toward: number): number {
  return Math.abs(toward) < innerRadius ? Math.sqrt(innerRadius ** 2 - toward ** 2) : 0;
}

/** How much of the depth of the channel is left at `across` (1 before the taper, 0 at the end). */
export function taperAt(strip: Pick<ChannelStrip, 'length' | 'taper'>, across: number): number {
  return strip.taper <= 0 ? 1 : 1 - smoothstep(strip.length - strip.taper, strip.length, across);
}

/** The rows of a strip: for each row, the `across` of each line of `towards`. */
function rowsOf(strip: ChannelStrip, towards: readonly number[]): number[][] {
  const starts = towards.map((toward) => stripStart(strip.innerRadius, toward));
  const nearest = Math.min(...starts);
  const count = Math.max(1, Math.ceil((strip.length - nearest) / strip.step));
  const rows: number[][] = [];
  for (let row = 0; row <= count; row += 1) {
    const share = row / count;
    rows.push(starts.map((start) => start + (strip.length - start) * share));
  }
  return rows;
}

type Point3 = readonly [number, number, number];

interface Builder {
  readonly positions: number[];
  readonly normals: number[];
  readonly segments: number[];
}

function triangle(builder: Builder, points: readonly Point3[], segment: number): void {
  const [a, b, c] = points;
  if (a === undefined || b === undefined || c === undefined) return;
  const e1 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
  const e2 = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
  let nx = (e1[1] ?? 0) * (e2[2] ?? 0) - (e1[2] ?? 0) * (e2[1] ?? 0);
  let ny = (e1[2] ?? 0) * (e2[0] ?? 0) - (e1[0] ?? 0) * (e2[2] ?? 0);
  let nz = (e1[0] ?? 0) * (e2[1] ?? 0) - (e1[1] ?? 0) * (e2[0] ?? 0);
  const length = Math.hypot(nx, ny, nz);
  if (length < 1e-9) return;
  // Faces point up or toward the open channel: flip any that point down.
  if (ny < 0 && Math.abs(ny) > 1e-6 * length) {
    builder.positions.push(...a, ...c, ...b);
    nx = -nx;
    ny = -ny;
    nz = -nz;
  } else {
    builder.positions.push(...a, ...b, ...c);
  }
  for (let corner = 0; corner < 3; corner += 1) {
    builder.normals.push(nx / length, ny / length, nz / length);
    builder.segments.push(segment);
  }
}

function finish(builder: Builder): StripMesh {
  return {
    positions: Float32Array.from(builder.positions),
    normals: Float32Array.from(builder.normals),
    segments: Uint16Array.from(builder.segments),
  };
}

/**
 * The points of the first row between two lines of the cross section, on the disc's circle:
 * `[across, toward, share]` from the first line to the second, `share` running 0 to 1 along
 * `toward` (for the heights). Just the two ends when the lines start off the circle or at the
 * same `toward`.
 */
function arcBetween(
  strip: ChannelStrip,
  first: number,
  second: number,
): readonly (readonly [number, number, number])[] {
  const startA = stripStart(strip.innerRadius, first);
  const startB = stripStart(strip.innerRadius, second);
  const ends = [
    [startA, first, 0],
    [startB, second, 1],
  ] as const;
  if (strip.innerRadius <= 0 || startA <= 0 || startB <= 0 || first === second) return ends;
  const angleA = Math.atan2(first, startA);
  const angleB = Math.atan2(second, startB);
  const steps = Math.ceil((Math.abs(angleB - angleA) * strip.innerRadius) / ARC_STEP_METERS);
  if (steps <= 1) return ends;
  const points: (readonly [number, number, number])[] = [];
  for (let step = 0; step <= steps; step += 1) {
    const angle = angleA + ((angleB - angleA) * step) / steps;
    const toward = step === steps ? second : Math.sin(angle) * strip.innerRadius;
    const across = step === steps ? startB : Math.cos(angle) * strip.innerRadius;
    points.push([across, step === 0 ? first : toward, (toward - first) / (second - first)]);
  }
  return points;
}

/**
 * The triangles of the first band of one segment: from the arc points of the first row to the
 * two corners of the second row, fanned from those corners so no vertex sits on another
 * triangle's edge.
 */
function firstBand(
  builder: Builder,
  arc: readonly Point3[],
  nextFirst: Point3,
  nextSecond: Point3,
  segment: number,
): void {
  if (arc.length === 2) {
    const [a, b] = arc;
    if (a === undefined || b === undefined) return;
    triangle(builder, [a, b, nextFirst], segment);
    triangle(builder, [b, nextSecond, nextFirst], segment);
    return;
  }
  const middle = Math.floor((arc.length - 1) / 2);
  for (let index = 0; index < arc.length - 1; index += 1) {
    const a = arc[index];
    const b = arc[index + 1];
    if (a === undefined || b === undefined) continue;
    triangle(builder, [a, b, index < middle ? nextFirst : nextSecond], segment);
  }
  const pivot = arc[middle];
  if (pivot !== undefined) triangle(builder, [pivot, nextSecond, nextFirst], segment);
}

/** The ground of a channel strip. */
export function buildChannelGround(strip: ChannelStrip): StripMesh {
  const towards = strip.section.map(([toward]) => toward);
  const rows = rowsOf(strip, towards);
  const builder: Builder = { positions: [], normals: [], segments: [] };
  const point = (across: number, toward: number, up: number): Point3 => {
    const at = frameToWorld(strip.frame, across * strip.side, toward);
    return [at.x, up * taperAt(strip, across), at.z];
  };
  const vertex = (row: readonly number[], column: number): Point3 => {
    const [toward, up] = strip.section[column] ?? [0, 0];
    return point(row[column] ?? 0, toward, up);
  };
  for (let index = 0; index < rows.length - 1; index += 1) {
    const here = rows[index];
    const next = rows[index + 1];
    if (here === undefined || next === undefined) continue;
    for (let column = 0; column < strip.section.length - 1; column += 1) {
      if (index === 0) {
        const [t1, u1] = strip.section[column] ?? [0, 0];
        const [t2, u2] = strip.section[column + 1] ?? [0, 0];
        const arc = arcBetween(strip, t1, t2).map(([across, toward, share]) =>
          point(across, toward, u1 + (u2 - u1) * share),
        );
        firstBand(builder, arc, vertex(next, column), vertex(next, column + 1), column);
        continue;
      }
      const a = vertex(here, column);
      const b = vertex(here, column + 1);
      const c = vertex(next, column);
      const d = vertex(next, column + 1);
      triangle(builder, [a, b, c], column);
      triangle(builder, [b, d, c], column);
    }
  }
  return finish(builder);
}

/**
 * The span of `toward` under the water: from where the cross section first dips below `level`
 * to where it last rises above it. Undefined when the channel holds no water at that level.
 */
export function waterSpan(
  section: readonly SectionPoint[],
  level: number,
): readonly [number, number] | undefined {
  const crossing = (a: SectionPoint, b: SectionPoint): number =>
    a[1] === b[1] ? a[0] : a[0] + ((b[0] - a[0]) * (level - a[1])) / (b[1] - a[1]);
  let start: number | undefined;
  let end: number | undefined;
  for (let index = 1; index < section.length; index += 1) {
    const before = section[index - 1];
    const point = section[index];
    if (before === undefined || point === undefined) continue;
    if (start === undefined && before[1] >= level && point[1] < level) {
      start = crossing(before, point);
    }
    if (before[1] < level && point[1] >= level) end = crossing(before, point);
  }
  return start === undefined || end === undefined || end <= start ? undefined : [start, end];
}

/** The water surface of a channel strip at `level`: flat, between the banks of `waterSpan`. */
export function buildChannelWater(strip: ChannelStrip, level: number): StripMesh {
  const span = waterSpan(strip.section, level);
  const builder: Builder = { positions: [], normals: [], segments: [] };
  if (span === undefined) return finish(builder);
  const rows = rowsOf(strip, span);
  const point = (across: number, toward: number): Point3 => {
    const at = frameToWorld(strip.frame, across * strip.side, toward);
    return [at.x, level, at.z];
  };
  const vertex = (row: readonly number[], column: number): Point3 =>
    point(row[column] ?? 0, span[column] ?? 0);
  for (let index = 0; index < rows.length - 1; index += 1) {
    const here = rows[index];
    const next = rows[index + 1];
    if (here === undefined || next === undefined) continue;
    if (index === 0) {
      const arc = arcBetween(strip, span[0], span[1]).map(([across, toward]) =>
        point(across, toward),
      );
      firstBand(builder, arc, vertex(next, 0), vertex(next, 1), 0);
      continue;
    }
    const a = vertex(here, 0);
    const b = vertex(here, 1);
    const c = vertex(next, 0);
    const d = vertex(next, 1);
    triangle(builder, [a, b, c], 0);
    triangle(builder, [b, d, c], 0);
  }
  return finish(builder);
}
