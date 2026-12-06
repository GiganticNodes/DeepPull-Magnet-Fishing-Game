import { LAKE_IDS, type LakeId } from '@deeppull/game-data';

import {
  NARROW_ROAD_METERS,
  WIDE_ROAD_METERS,
  bridgeOf,
  roadOf,
  type RoadPoint,
} from '../world-layout.ts';
import { linearOf, type Rgb } from './colors.ts';
import { ROAD_COLORS } from './palette.ts';

/**
 * The road surfaces as one mesh (PRD 15.3 group 1): a ribbon along the center line of each
 * road with a slight crown, gravel or grass shoulders, painted lines on the wide roads, wheel
 * ruts and a grass strip on the narrow forest track, and planks on the weight limited bridge.
 * Every strip of the cross section has its own flat color. Pure: plain arrays for one
 * `BufferGeometry` and one draw call.
 */

/** The surface lies this far above the flat ground under it. */
export const ROAD_LIFT = 0.04;

export type RoadSurface = 'asphalt' | 'track' | 'deck';

/** A cross section: edges from left to right as seen facing the lake, and a color per strip. */
export interface Profile {
  /** Offset of each edge from the center line, to the right. */
  readonly offsets: readonly number[];
  /** Height of each edge above `ROAD_LIFT`. */
  readonly heights: readonly number[];
  /** Color of each strip between two edges. Center marks are drawn only on dashes. */
  readonly strips: readonly (keyof typeof ROAD_COLORS | 'mark')[];
}

/**
 * Paint dashes are this long, with gaps as long, in the same phase on every road: a dash covers
 * `[2k * DASH_METERS, (2k + 1) * DASH_METERS)` road meters (the aprons fade the same dashes).
 */
export const DASH_METERS = 6;
/** No center marks this close to the junction, where the roads overlap (the plain paint). */
const MARK_FROM_METERS = 24;
/** Width of the painted edge line of the asphalt, inside the road's edge, in meters. */
export const EDGE_LINE_METERS = 0.2;
/** Half the width of the painted center line of the asphalt, in meters. */
export const CENTER_MARK_HALF_METERS = 0.08;

/** A stretch of a road in meters from the town junction, `from` before `to`. */
export interface RoadSpan {
  readonly from: number;
  readonly to: number;
}

/**
 * The scanned surface a strip of the road draws its detail from (bug 117, the road material in
 * `scenes/world/road-material.ts`): the worn asphalt of the carriageway and its paint, the gravel
 * of the shoulders, the soil of the forest track, or the plain planks of the old bridge.
 */
export type RoadDetail = 'asphalt' | 'gravel' | 'soil' | 'plank';

/**
 * The code of each detail in `RoadMesh.surface`. An apron blends the codes of neighbours along
 * its breakup (asphalt to gravel to soil), so the order is the order of that path.
 */
export const ROAD_DETAIL_CODES: Readonly<Record<RoadDetail, number>> = {
  asphalt: 0,
  gravel: 1,
  soil: 2,
  plank: 3,
};

/** Floats per vertex of `RoadMesh.surface`: detail code, across, along, paint. */
export const ROAD_SURFACE_STRIDE = 4;

/**
 * The `across` of a vertex that lies off every lane (a junction's corner piece): far past any
 * road's edge, so no lane wear, edge crack, or patch reaches it.
 */
export const OFF_LANE_ACROSS = 99;

/** A stretch of a road's shoulder drawn in another surface's color, in road meters. */
export interface ShoulderSpan extends RoadSpan {
  /** Linear color of the surface. */
  readonly color: Rgb;
  /** The scanned detail of the surface; gravel when left out. */
  readonly detail?: RoadDetail;
}

/**
 * Where the asphalt of one road is painted, in road meters; left and right as seen facing the
 * lake. The ribbon is cut at every end of a span, so paint starts and stops exactly where the
 * plan says, not at the road's sample points. Only the asphalt takes paint.
 */
export interface RoadPaint {
  /** The edge line of each side. */
  readonly edge: { readonly left: readonly RoadSpan[]; readonly right: readonly RoadSpan[] };
  /**
   * Where a way in (a lot's driveway, footpath, forecourt, or farmyard) crosses the gravel
   * shoulder of a side up to the edge line: the shoulder takes the way's surface there.
   */
  readonly shoulder: {
    readonly left: readonly ShoulderSpan[];
    readonly right: readonly ShoulderSpan[];
  };
  /**
   * Where the shoulder and the edge line strip of a side lie inside another road's carriageway
   * (a junction's crossing): they are drawn as plain asphalt there.
   */
  readonly paved: { readonly left: readonly RoadSpan[]; readonly right: readonly RoadSpan[] };
  /** The center line: its dashes, and solid stretches. */
  readonly center: readonly RoadSpan[];
  /** The stop bars across the lane of each side, from the center line to the edge line. */
  readonly stop: { readonly left: readonly RoadSpan[]; readonly right: readonly RoadSpan[] };
}

/** The paint of every road: what the ribbon draws on its asphalt. */
export type RoadPaintPlan = (lakeId: LakeId) => RoadPaint;

/** The dashes of the center line over `[from, to]` road meters, in the shared phase. */
export function centerDashes(from: number, to: number): RoadSpan[] {
  const dashes: RoadSpan[] = [];
  const first = Math.floor(from / (2 * DASH_METERS));
  for (let k = first; k * 2 * DASH_METERS < to; k += 1) {
    const start = Math.max(from, k * 2 * DASH_METERS);
    const end = Math.min(to, (k * 2 + 1) * DASH_METERS);
    if (end > start) dashes.push({ from: start, to: end });
  }
  return dashes;
}

/**
 * The paint of a road on its own, without its junctions and the ways in beside it: edge lines
 * along the whole road and center dashes away from the junction. The world's plan is
 * `worldRoadPaint` (`road-markings.ts`).
 */
export function plainRoadPaint(lakeId: LakeId): RoadPaint {
  const length = roadOf(lakeId).at(-1)?.meters ?? 0;
  const whole = [{ from: 0, to: length }];
  return {
    edge: { left: whole, right: whole },
    shoulder: { left: [], right: [] },
    paved: { left: [], right: [] },
    center: centerDashes(MARK_FROM_METERS, length),
    stop: { left: [], right: [] },
  };
}

/** True when `meters` lies inside one of the spans. */
export function inSpans(spans: readonly RoadSpan[], meters: number): boolean {
  return spans.some((span) => meters >= span.from && meters < span.to);
}

/**
 * The strip each surface draws outside its edge (the road's width), in meters: the gravel
 * shoulder of the asphalt, the verge of a track, the edge planks of the deck. Everything that
 * keeps off the drawn road (the grass blades) keeps off these too.
 */
export const ROAD_SHOULDERS: Readonly<Record<RoadSurface, number>> = {
  asphalt: 1,
  track: 0.8,
  deck: 0.3,
};

/** The surface of a road of this width off the bridge span. */
export function surfaceOfWidth(width: number): Exclude<RoadSurface, 'deck'> {
  return width > (WIDE_ROAD_METERS + NARROW_ROAD_METERS) / 2 ? 'asphalt' : 'track';
}

/** The surface at a point of a road. */
export function surfaceOf(lakeId: LakeId, point: RoadPoint): RoadSurface {
  const bridge = bridgeOf(lakeId);
  if (bridge !== undefined && point.meters >= bridge.start && point.meters <= bridge.end) {
    return 'deck';
  }
  return surfaceOfWidth(point.width);
}

/** The cross section of a road surface of this width. */
export function profileOf(surface: RoadSurface, width: number): Profile {
  const half = width / 2;
  const outer = half + ROAD_SHOULDERS[surface];
  switch (surface) {
    case 'asphalt':
      return {
        offsets: [
          -outer,
          -half,
          -(half - EDGE_LINE_METERS),
          -CENTER_MARK_HALF_METERS,
          CENTER_MARK_HALF_METERS,
          half - EDGE_LINE_METERS,
          half,
          outer,
        ],
        heights: [-0.025, 0, 0.012, 0.06, 0.06, 0.012, 0, -0.025],
        strips: ['gravel', 'line', 'asphalt', 'mark', 'asphalt', 'line', 'gravel'],
      };
    case 'track':
      return {
        offsets: [-outer, -half, -0.95, -0.35, 0.35, 0.95, half, outer],
        heights: [-0.025, 0, 0.02, 0.035, 0.035, 0.02, 0, -0.025],
        strips: ['verge', 'dirt', 'rut', 'grassStrip', 'rut', 'dirt', 'verge'],
      };
    case 'deck':
      return {
        offsets: [-outer, -half, -(half - 0.25), -0.08, 0.08, half - 0.25, half, outer],
        heights: [0.02, 0.02, 0.04, 0.05, 0.05, 0.04, 0.02, 0.02],
        strips: ['plankEdge', 'plankEdge', 'plank', 'plank', 'plank', 'plankEdge', 'plankEdge'],
      };
  }
}

/** Edges per cross section: the same for every surface, so strips connect across a change. */
export const ROAD_EDGES = 8;

export interface RoadMesh {
  /** Triangles, three vertices each, in world coordinates. */
  readonly positions: Float32Array;
  readonly normals: Float32Array;
  /** Linear colors per vertex. */
  readonly colors: Float32Array;
  /**
   * What the textured road material reads per vertex (`ROAD_SURFACE_STRIDE` floats): the code
   * of its detail (`ROAD_DETAIL_CODES`, a blend of two neighbours on an apron), its offset
   * across the road from the center line in meters (to the right facing the lake), its road
   * meters along the road, and its share of paint (0 to 1).
   */
  readonly surface: Float32Array;
}

/** The detail and paint of one strip of a cross section. */
export interface StripSurface {
  readonly detail: RoadDetail;
  /** 1 on a painted line, 0 elsewhere. */
  readonly paint: number;
}

const LINEAR: Readonly<Record<keyof typeof ROAD_COLORS, Rgb>> = Object.fromEntries(
  Object.entries(ROAD_COLORS).map(([name, hex]) => [name, linearOf(hex)]),
) as Record<keyof typeof ROAD_COLORS, Rgb>;

/** The unit direction of a road at a point: from the point before to the point after. */
function tangentAt(road: readonly RoadPoint[], index: number): { x: number; z: number } {
  const before = road[Math.max(0, index - 1)];
  const after = road[Math.min(road.length - 1, index + 1)];
  if (before === undefined || after === undefined) return { x: 0, z: 1 };
  const dx = after.x - before.x;
  const dz = after.z - before.z;
  const length = Math.hypot(dx, dz) || 1;
  return { x: dx / length, z: dz / length };
}

/**
 * The color of strip `edge` (its index in the cross section) of a piece of road around `meters`,
 * on the segment `segment` of its road. The asphalt takes the paint plan: edge lines, the center
 * line, stop bars, plain asphalt where a side lies inside a junction's crossing, and the surface of
 * a way in where it crosses the shoulder.
 */
function stripColor(
  strip: Profile['strips'][number],
  edge: number,
  surface: RoadSurface,
  paint: RoadPaint,
  meters: number,
  segment: number,
): Rgb {
  if (surface === 'asphalt') {
    // Strips of the asphalt, left to right: shoulder, line, lane, mark, lane, line, shoulder.
    const side = edge < 3 ? 'left' : 'right';
    switch (edge) {
      case 0:
      case 6: {
        if (inSpans(paint.paved[side], meters)) return LINEAR.asphalt;
        const way = paint.shoulder[side].find((span) => meters >= span.from && meters < span.to);
        return way?.color ?? LINEAR.gravel;
      }
      case 1:
      case 5:
        return inSpans(paint.edge[side], meters) && !inSpans(paint.paved[side], meters)
          ? LINEAR.line
          : LINEAR.asphalt;
      case 2:
      case 4:
        return inSpans(paint.stop[side], meters) ? LINEAR.line : LINEAR.asphalt;
      case 3:
        return inSpans(paint.center, meters) ? LINEAR.line : LINEAR.asphalt;
    }
  }
  if (strip === 'mark') return LINEAR.asphalt;
  if (strip === 'plank' && segment % 2 === 1) return LINEAR.plankEdge;
  return LINEAR[strip];
}

/**
 * The detail and paint of strip `edge` of a piece of road around `meters`, as `stripColor` paints
 * it: the asphalt's lane, its lines, and the plain asphalt of a crossing draw the asphalt scan
 * (painted where the plan paints); the shoulder draws gravel, or the surface of a way in that
 * crosses it; the track draws soil; the deck its planks.
 */
export function stripSurface(
  edge: number,
  surface: RoadSurface,
  paint: RoadPaint,
  meters: number,
): StripSurface {
  if (surface === 'track') return { detail: 'soil', paint: 0 };
  if (surface === 'deck') return { detail: 'plank', paint: 0 };
  const side = edge < 3 ? 'left' : 'right';
  switch (edge) {
    case 0:
    case 6: {
      if (inSpans(paint.paved[side], meters)) return { detail: 'asphalt', paint: 0 };
      const way = paint.shoulder[side].find((span) => meters >= span.from && meters < span.to);
      return { detail: way === undefined ? 'gravel' : (way.detail ?? 'gravel'), paint: 0 };
    }
    case 1:
    case 5: {
      const line = inSpans(paint.edge[side], meters) && !inSpans(paint.paved[side], meters);
      return { detail: 'asphalt', paint: line ? 1 : 0 };
    }
    case 2:
    case 4:
      return { detail: 'asphalt', paint: inSpans(paint.stop[side], meters) ? 1 : 0 };
    default:
      return { detail: 'asphalt', paint: inSpans(paint.center, meters) ? 1 : 0 };
  }
}

/**
 * The offset of every edge of a cross section across the road, from the middle of its outer
 * edges (every profile is symmetric), to the right: the edges of a cut or blended section too.
 */
export function sectionAcross(section: readonly SectionEdge[]): number[] {
  const left = section[0];
  const right = section.at(-1);
  if (left === undefined || right === undefined) return section.map(() => 0);
  const cx = (left.x + right.x) / 2;
  const cz = (left.z + right.z) / 2;
  const length = Math.hypot(right.x - left.x, right.z - left.z) || 1;
  const ux = (right.x - left.x) / length;
  const uz = (right.z - left.z) / length;
  return section.map((edge) => (edge.x - cx) * ux + (edge.z - cz) * uz);
}

/** Every road meter where the paint of a road starts or stops, sorted. */
function paintCuts(paint: RoadPaint): number[] {
  const cuts = new Set<number>();
  const add = (spans: readonly RoadSpan[]) => {
    for (const span of spans) {
      cuts.add(span.from);
      cuts.add(span.to);
    }
  };
  add(paint.edge.left);
  add(paint.edge.right);
  add(paint.shoulder.left);
  add(paint.shoulder.right);
  add(paint.paved.left);
  add(paint.paved.right);
  add(paint.center);
  add(paint.stop.left);
  add(paint.stop.right);
  return [...cuts].sort((a, b) => a - b);
}

/** A cross section between two others, `share` of the way from `a` to `b`. */
function lerpSection(
  a: readonly SectionEdge[],
  b: readonly SectionEdge[],
  share: number,
): SectionEdge[] {
  return a.map((edge, index) => {
    const other = b[index] ?? edge;
    return {
      x: edge.x + (other.x - edge.x) * share,
      y: edge.y + (other.y - edge.y) * share,
      z: edge.z + (other.z - edge.z) * share,
    };
  });
}

/**
 * A stretch of a road the ribbon leaves out, in meters from the junction: the bridge span while
 * the Bridge Creek location draws its own approaches and deck there.
 */
export interface RoadGap {
  readonly lakeId: LakeId;
  readonly start: number;
  readonly end: number;
}

/** True when the segment from `from` to `to` meters of a road lies inside a gap. */
export function inRoadGap(
  gaps: readonly RoadGap[],
  lakeId: LakeId,
  from: number,
  to: number,
): boolean {
  return gaps.some((gap) => gap.lakeId === lakeId && from >= gap.start && to <= gap.end);
}

/**
 * A part of a road segment that lies outside every gap, as shares of the segment (0 at its
 * first point, 1 at the next). `keeps` names the point whose cross section the part takes: both
 * for a whole segment (the ribbon blends from one section to the next, as at the bridge with no
 * gap), `here` for a part cut short by a gap, `next` for a part that starts where a gap ends.
 * A cut part keeps its own surface and width up to the gap, so the ribbon ends square at the
 * gap's edge in the surface of the road outside it: no planks and no narrowing past the end of
 * the span, where the Bridge Creek location's ramps take over.
 */
export interface SegmentPiece {
  readonly from: number;
  readonly to: number;
  readonly keeps: 'both' | 'here' | 'next';
}

/** The parts of the segment from `fromMeters` to `toMeters` of a road outside every gap. */
export function segmentPieces(
  gaps: readonly RoadGap[],
  lakeId: LakeId,
  fromMeters: number,
  toMeters: number,
): SegmentPiece[] {
  let parts: (readonly [number, number])[] = [[fromMeters, toMeters]];
  for (const gap of gaps) {
    if (gap.lakeId !== lakeId) continue;
    parts = parts.flatMap(([start, end]): (readonly [number, number])[] => {
      if (end <= gap.start || start >= gap.end) return [[start, end]];
      const kept: (readonly [number, number])[] = [];
      if (start < gap.start) kept.push([start, gap.start]);
      if (end > gap.end) kept.push([gap.end, end]);
      return kept;
    });
  }
  const length = toMeters - fromMeters;
  return parts.map(([start, end]) => ({
    from: length > 0 ? (start - fromMeters) / length : 0,
    to: length > 0 ? (end - fromMeters) / length : 1,
    keeps:
      start === fromMeters && end === toMeters ? 'both' : start === fromMeters ? 'here' : 'next',
  }));
}

/**
 * The cross section at `share` of the segment from `point` to `after`, in the surface and at the
 * width of `source` (one of the two), facing along the segment.
 */
export function cutSection(
  lakeId: LakeId,
  point: RoadPoint,
  after: RoadPoint,
  share: number,
  source: RoadPoint,
): SectionEdge[] {
  const dx = after.x - point.x;
  const dz = after.z - point.z;
  const length = Math.hypot(dx, dz) || 1;
  const rightX = -dz / length;
  const rightZ = dx / length;
  const x = point.x + dx * share;
  const z = point.z + dz * share;
  const profile = profileOf(surfaceOf(lakeId, source), source.width);
  return profile.offsets.map((offset, edge) => ({
    x: x + rightX * offset,
    y: ROAD_LIFT + (profile.heights[edge] ?? 0),
    z: z + rightZ * offset,
  }));
}

/** An edge of a cross section in world coordinates. */
export interface SectionEdge {
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

/** Every edge of every cross section of a road, in world coordinates, one array per road point. */
export function roadSections(lakeId: LakeId): readonly (readonly SectionEdge[])[] {
  const road = roadOf(lakeId);
  return road.map((point, index) => {
    const tangent = tangentAt(road, index);
    // Right of the way of travel: (-tangent.z, tangent.x).
    const rightX = -tangent.z;
    const rightZ = tangent.x;
    const profile = profileOf(surfaceOf(lakeId, point), point.width);
    return profile.offsets.map((offset, edge) => ({
      x: point.x + rightX * offset,
      y: ROAD_LIFT + (profile.heights[edge] ?? 0),
      z: point.z + rightZ * offset,
    }));
  });
}

/**
 * Builds the ribbons of every road, without the stretches of `gaps`, painted by `paint`. A
 * segment is cut wherever the paint starts or stops inside it; the cut sections lie on the
 * straight lines between the segment's own sections, so the surface keeps its shape.
 */
export function buildRoadMesh(
  lakeIds: readonly LakeId[] = LAKE_IDS,
  gaps: readonly RoadGap[] = [],
  paint: RoadPaintPlan = plainRoadPaint,
): RoadMesh {
  const positions: number[] = [];
  const normals: number[] = [];
  const colors: number[] = [];
  const surfaces: number[] = [];

  const vertex = (
    v: SectionEdge,
    color: Rgb,
    strip: StripSurface,
    across: number,
    along: number,
  ) => {
    positions.push(v.x, v.y, v.z);
    colors.push(color[0], color[1], color[2]);
    surfaces.push(ROAD_DETAIL_CODES[strip.detail], across, along, strip.paint);
  };

  for (const lakeId of lakeIds) {
    const road = roadOf(lakeId);
    const sections = roadSections(lakeId);
    const plan = paint(lakeId);
    const cuts = paintCuts(plan);
    for (let index = 0; index < road.length - 1; index += 1) {
      const point = road[index];
      const here = sections[index];
      const next = sections[index + 1];
      if (point === undefined || here === undefined || next === undefined) continue;
      const after = road[index + 1];
      if (after === undefined) continue;
      for (const piece of segmentPieces(gaps, lakeId, point.meters, after.meters)) {
        // The part takes the surface of the point it keeps; a whole segment, its first point's.
        const source = piece.keeps === 'next' ? after : point;
        const surface = surfaceOf(lakeId, source);
        const profile = profileOf(surface, source.width);
        const start =
          piece.keeps === 'next' ? cutSection(lakeId, point, after, piece.from, after) : here;
        const end =
          piece.keeps === 'here' ? cutSection(lakeId, point, after, piece.to, point) : next;
        const span = after.meters - point.meters;
        const from = point.meters + span * piece.from;
        const to = point.meters + span * piece.to;
        // The piece is cut wherever the paint starts or stops inside it.
        const stops = [from, ...cuts.filter((cut) => cut > from && cut < to), to];
        for (let part = 0; part < stops.length - 1; part += 1) {
          const partFrom = stops[part] ?? from;
          const partTo = stops[part + 1] ?? to;
          const length = to - from;
          const first =
            part === 0
              ? start
              : lerpSection(start, end, length > 0 ? (partFrom - from) / length : 0);
          const last =
            part === stops.length - 2
              ? end
              : lerpSection(start, end, length > 0 ? (partTo - from) / length : 1);
          const meters = (partFrom + partTo) / 2;
          const acrossFirst = sectionAcross(first);
          const acrossLast = sectionAcross(last);
          for (let edge = 0; edge < ROAD_EDGES - 1; edge += 1) {
            const a = first[edge];
            const a1 = first[edge + 1];
            const b = last[edge];
            const b1 = last[edge + 1];
            const strip = profile.strips[edge];
            if (a === undefined || a1 === undefined || b === undefined || b1 === undefined) {
              continue;
            }
            if (strip === undefined) continue;
            const color = stripColor(strip, edge, surface, plan, meters, index);
            const look = stripSurface(edge, surface, plan, meters);
            const across = (section: number[], at: number) => section[at] ?? 0;
            // Counter clockwise seen from above: (a, a1, b) and (a1, b1, b).
            vertex(a, color, look, across(acrossFirst, edge), partFrom);
            vertex(a1, color, look, across(acrossFirst, edge + 1), partFrom);
            vertex(b, color, look, across(acrossLast, edge), partTo);
            vertex(a1, color, look, across(acrossFirst, edge + 1), partFrom);
            vertex(b1, color, look, across(acrossLast, edge + 1), partTo);
            vertex(b, color, look, across(acrossLast, edge), partTo);
          }
        }
      }
    }
  }

  // Flat normals, one per triangle.
  for (let offset = 0; offset < positions.length; offset += 9) {
    const ax = positions[offset] ?? 0;
    const ay = positions[offset + 1] ?? 0;
    const az = positions[offset + 2] ?? 0;
    const e1x = (positions[offset + 3] ?? 0) - ax;
    const e1y = (positions[offset + 4] ?? 0) - ay;
    const e1z = (positions[offset + 5] ?? 0) - az;
    const e2x = (positions[offset + 6] ?? 0) - ax;
    const e2y = (positions[offset + 7] ?? 0) - ay;
    const e2z = (positions[offset + 8] ?? 0) - az;
    const nx = e1y * e2z - e1z * e2y;
    const ny = e1z * e2x - e1x * e2z;
    const nz = e1x * e2y - e1y * e2x;
    const length = Math.hypot(nx, ny, nz) || 1;
    for (let corner = 0; corner < 3; corner += 1) {
      normals.push(nx / length, ny / length, nz / length);
    }
  }

  return {
    positions: Float32Array.from(positions),
    normals: Float32Array.from(normals),
    colors: Float32Array.from(colors),
    surface: Float32Array.from(surfaces),
  };
}
