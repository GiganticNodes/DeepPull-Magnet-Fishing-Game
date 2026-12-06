import { LAKE_IDS, type LakeId } from '@deeppull/game-data';

import { linearColor } from '../../engine/math/color.ts';
import { LOT_PAVING_COLORS } from '../../scenes/world/roadside-paving.ts';
import { distanceToOutline, pavingOutline } from '../placement/access.ts';
import type { GroundSpot } from '../placement/footing.ts';
import { roadJunctions, type Junction } from '../placement/junctions.ts';
import { roadsideLots, type LotPaving } from '../placement/roadside-lots.ts';
import { WAIT_SETBACK_METERS } from '../traffic/junction-turns.ts';
import { STOP_LINE_METERS } from '../traffic/traffic-network.ts';
import { forwardOf, pointAlong, roadLength, roadOf, type Place } from '../world-layout.ts';
import { linearOf, type Rgb } from './colors.ts';
import { ROAD_COLORS } from './palette.ts';
import {
  EDGE_LINE_METERS,
  OFF_LANE_ACROSS,
  ROAD_DETAIL_CODES,
  ROAD_EDGES,
  ROAD_LIFT,
  ROAD_SHOULDERS,
  centerDashes,
  roadSections,
  type RoadDetail,
  type RoadMesh,
  type RoadPaint,
  type RoadPaintPlan,
  type RoadSpan,
  type ShoulderSpan,
} from './road-mesh.ts';
import { roadSurfaceHeight } from './road-surface.ts';

/**
 * The road markings of the region (presentation only, off chain): where the asphalt is painted,
 * as real roads are. An edge line runs along each side of the carriageway and stops where the
 * road meets another: at a junction it leaves the edge where the corner's curve begins and turns
 * around the corner on that curve to the edge of the next road, so no line crosses the mouth of
 * a road or the crossing, and the shoulders of a road inside the crossing are asphalt. Nowhere
 * else does an edge line break: a driveway, a footpath, a forecourt, or a farmyard meets the road
 * over an unbroken line, as on a rural road, and only the gravel shoulder gives way to its surface
 * between the line and the lot. The center line starts at the stop bar of each road's lane into a junction (where the cars
 * wait, `traffic-network.ts`), solid on the approach, dashed beyond. The ribbon (`road-mesh.ts`)
 * draws the plan; the corners are their own small pieces (`buildCornerMesh`). Pure and
 * deterministic.
 */

/** Radius of a junction corner's curve at the carriageway's edge: the shoulder's width. */
export const CORNER_RADIUS_METERS = ROAD_SHOULDERS.asphalt;
/** The way a road leaves a junction is read this far along it, about where its corners lie. */
const CORNER_PROBE_METERS = 5;
/** Roads that meet at a wider angle than this have no corner between them (a straight edge). */
const MAX_CORNER_RADIANS = (150 * Math.PI) / 180;
/** Depth of the stop bar along the road, in meters. */
export const STOP_BAR_METERS = 0.3;
/** Between the front of a waiting car and the stop bar, in meters. */
const STOP_BAR_CLEARANCE_METERS = 0.2;
/** From the junction to the far end of the stop bar, where the center line starts. */
export const STOP_BAR_FROM_METERS =
  STOP_LINE_METERS + WAIT_SETBACK_METERS - STOP_BAR_CLEARANCE_METERS - STOP_BAR_METERS;
/** The center line is solid from the stop bar to this far from the junction, then dashed. */
const SOLID_APPROACH_TO_METERS = 18;
/** The surface each kind of way in is drawn in (`roadside-paving.ts`), as linear colors. */
export const WAY_COLORS: Readonly<Record<LotPaving['kind'], Rgb>> = {
  driveway: linearColor(LOT_PAVING_COLORS.driveway),
  path: linearColor(LOT_PAVING_COLORS.path),
  forecourt: linearColor(LOT_PAVING_COLORS.forecourt),
  farmyard: linearColor(LOT_PAVING_COLORS.farmyard),
};
/**
 * The scanned detail the road shoulder draws where each kind of way in crosses it (bug 117): the
 * paved ways the fine asphalt aggregate (a concrete forecourt is as smooth), the footpaths the
 * gravel, the farmyards the soil.
 */
export const WAY_DETAILS: Readonly<Record<LotPaving['kind'], RoadDetail>> = {
  driveway: 'asphalt',
  path: 'gravel',
  forecourt: 'asphalt',
  farmyard: 'soil',
};
/** Where two ways overlap, the upper layer shows (`ground-layers.ts`): the paving over the ways. */
const WAY_LAYER: Readonly<Record<LotPaving['kind'], number>> = {
  driveway: 0,
  path: 0,
  farmyard: 0,
  forecourt: 1,
};
/** The shoulder is probed for ways in this often along the road, in meters. */
const WAY_STEP_METERS = 0.25;
/** Each end of a way across the shoulder is found to within this, in meters. */
const WAY_END_METERS = 0.002;
/** Paint shorter than this between two breaks is left off, in meters. */
export const MIN_PAINT_METERS = 1.5;
/** A corner piece lies this far over the ribbons under it, in meters. */
export const CORNER_LIFT = 0.005;
/** Steps of a corner's curve and of its asphalt from the corner point out to the curve. */
const CORNER_ARC_STEPS = 16;
const CORNER_RINGS = 6;
/** The curved line runs on this far over each straight edge line it joins, in meters. */
const LINE_OVERLAP_METERS = 0.06;

type Side = 'left' | 'right';

/** One road of a junction corner. */
export interface CornerRoad {
  readonly lakeId: LakeId;
  /** The side of the road (facing its lake) the corner lies on. */
  readonly side: Side;
  /** Road meters of the junction's middle. */
  readonly junction: number;
  /** Road meters where this road's edge meets the other road's edge. */
  readonly crossing: number;
  /** Road meters where the corner's curve leaves this road's edge. */
  readonly tangent: number;
}

/**
 * The corner between two neighbouring roads of a junction: their edges meet at `corner`, and
 * the carriageway turns from one to the other on a curve of `radius` around `center`, from
 * `start` (on the first road's edge) to `end` (on the second's).
 */
export interface JunctionCorner {
  readonly junctionId: string;
  readonly corner: Place;
  readonly center: Place;
  readonly radius: number;
  readonly start: Place;
  readonly end: Place;
  /** The angle of `start` around `center` (atan2 of z and x) and the signed turn to `end`. */
  readonly fromAngle: number;
  readonly sweep: number;
  readonly roads: readonly [CornerRoad, CornerRoad];
}

/** Width of a road's surface at a distance along it, between its points. */
export function roadWidthAt(lakeId: LakeId, meters: number): number {
  const road = roadOf(lakeId);
  for (let index = 1; index < road.length; index += 1) {
    const before = road[index - 1];
    const after = road[index];
    if (before === undefined || after === undefined) continue;
    if (after.meters < meters) continue;
    const span = after.meters - before.meters;
    const share = span > 0 ? Math.min(1, Math.max(0, (meters - before.meters) / span)) : 0;
    return before.width + (after.width - before.width) * share;
  }
  return road.at(-1)?.width ?? 0;
}

const cross = (a: Place, b: Place) => a.x * b.z - a.z * b.x;
const dot = (a: Place, b: Place) => a.x * b.x + a.z * b.z;
/** The right of a direction, as `world-layout.ts` turns it. */
const rightOf = (u: Place): Place => ({ x: -u.z, z: u.x });

/**
 * The corner of `CORNER_RADIUS_METERS` between two edges, each a point and the unit direction
 * away from the junction: where the edges meet, the curve's center, and where it leaves each.
 */
function fillet(
  pointA: Place,
  uA: Place,
  pointB: Place,
  uB: Place,
): { corner: Place; center: Place; start: Place; end: Place } | undefined {
  const denominator = cross(uA, uB);
  if (Math.abs(denominator) < 1e-9) return undefined;
  const w = { x: pointB.x - pointA.x, z: pointB.z - pointA.z };
  const along = cross(w, uB) / denominator;
  const corner = { x: pointA.x + uA.x * along, z: pointA.z + uA.z * along };
  const angle = Math.acos(Math.min(1, Math.max(-1, dot(uA, uB))));
  const radius = CORNER_RADIUS_METERS;
  const tangent = radius / Math.tan(angle / 2);
  const bisector = { x: uA.x + uB.x, z: uA.z + uB.z };
  const bisectorLength = Math.hypot(bisector.x, bisector.z) || 1;
  const toCenter = radius / Math.sin(angle / 2);
  return {
    corner,
    center: {
      x: corner.x + (bisector.x / bisectorLength) * toCenter,
      z: corner.z + (bisector.z / bisectorLength) * toCenter,
    },
    start: { x: corner.x + uA.x * tangent, z: corner.z + uA.z * tangent },
    end: { x: corner.x + uB.x * tangent, z: corner.z + uB.z * tangent },
  };
}

/**
 * The drawn edge of a road's carriageway at `meters` (`roadSections`, the ribbon's own edges):
 * the point, and the direction of the edge there toward the lake.
 */
function drawnEdgeAt(
  lakeId: LakeId,
  side: Side,
  meters: number,
): { point: Place; direction: Place } {
  const road = roadOf(lakeId);
  const sections = roadSections(lakeId);
  // The carriageway's edges in every cross section: the second and the second last.
  const edge = side === 'left' ? 1 : ROAD_EDGES - 2;
  let index = 0;
  while (index < road.length - 2 && (road[index + 1]?.meters ?? Infinity) <= meters) index += 1;
  const from = road[index]?.meters ?? 0;
  const to = road[index + 1]?.meters ?? from;
  const share = to > from ? (meters - from) / (to - from) : 0;
  const a = sections[index]?.[edge] ?? { x: 0, z: 0 };
  const b = sections[index + 1]?.[edge] ?? a;
  const length = Math.hypot(b.x - a.x, b.z - a.z) || 1;
  return {
    point: { x: a.x + (b.x - a.x) * share, z: a.z + (b.z - a.z) * share },
    direction: { x: (b.x - a.x) / length, z: (b.z - a.z) / length },
  };
}

/** The corners of a junction: one between each road and its neighbour on either side. */
export function cornersOf(junction: Junction): JunctionCorner[] {
  const arms = junction.roads.map((road) => {
    // The way the road leaves, read where its corners are (the junction's own heading is read
    // further out, where a road may already bend a little).
    const toward = pointAlong(road.lakeId, road.meters + road.direction * CORNER_PROBE_METERS);
    const length = Math.hypot(toward.x - junction.x, toward.z - junction.z);
    const u =
      length > 0
        ? { x: (toward.x - junction.x) / length, z: (toward.z - junction.z) / length }
        : forwardOf(road.heading);
    return { road, u, right: rightOf(u), half: roadWidthAt(road.lakeId, road.meters) / 2 };
  });
  const corners: JunctionCorner[] = [];
  const seen = new Set<string>();
  for (const [indexA, a] of arms.entries()) {
    for (const armSide of [1, -1] as const) {
      // The neighbour on this side: the least turn from this road toward that side.
      let best: { index: number; angle: number } | undefined;
      for (const [indexB, b] of arms.entries()) {
        if (indexB === indexA) continue;
        let angle = Math.atan2(armSide * dot(a.right, b.u), dot(a.u, b.u));
        if (angle <= 0) angle += 2 * Math.PI;
        if (best === undefined || angle < best.angle) best = { index: indexB, angle };
      }
      if (best === undefined || best.angle > MAX_CORNER_RADIANS) continue;
      const b = arms[best.index];
      if (b === undefined) continue;
      const key = [indexA, best.index].sort((x, y) => x - y).join(':');
      if (seen.has(key)) continue;
      seen.add(key);
      // The edge of each road on the side facing the other, first as straight lines from the
      // junction's middle.
      const offsetA = { x: a.right.x * armSide * a.half, z: a.right.z * armSide * a.half };
      const offsetB = { x: b.right.x * -armSide * b.half, z: b.right.z * -armSide * b.half };
      const rough = fillet(
        { x: junction.x + offsetA.x, z: junction.z + offsetA.z },
        a.u,
        { x: junction.x + offsetB.x, z: junction.z + offsetB.z },
        b.u,
      );
      if (rough === undefined) continue;
      const sideA: Side = armSide * a.road.direction > 0 ? 'right' : 'left';
      const sideB: Side = -armSide * b.road.direction > 0 ? 'right' : 'left';
      const roughMeters = (arm: typeof a, point: Place) =>
        arm.road.meters +
        arm.road.direction * dot({ x: point.x - junction.x, z: point.z - junction.z }, arm.u);
      // Then on the drawn edges where the curve leaves them, so the curve meets them exactly.
      const at = (arm: typeof a, side: Side, meters: number) => {
        const edge = drawnEdgeAt(arm.road.lakeId, side, meters);
        const sign = arm.road.direction;
        return {
          meters,
          sign,
          point: edge.point,
          u: { x: edge.direction.x * sign, z: edge.direction.z * sign },
        };
      };
      const edgeA = at(a, sideA, roughMeters(a, rough.start));
      const edgeB = at(b, sideB, roughMeters(b, rough.end));
      const exact = fillet(edgeA.point, edgeA.u, edgeB.point, edgeB.u);
      if (exact === undefined) continue;
      const fromAngle = Math.atan2(exact.start.z - exact.center.z, exact.start.x - exact.center.x);
      let sweep =
        Math.atan2(exact.end.z - exact.center.z, exact.end.x - exact.center.x) - fromAngle;
      while (sweep > Math.PI) sweep -= 2 * Math.PI;
      while (sweep < -Math.PI) sweep += 2 * Math.PI;
      const cornerRoad = (
        arm: typeof a,
        side: Side,
        edge: typeof edgeA,
        tangentPoint: Place,
      ): CornerRoad => {
        const metersOf = (point: Place) =>
          edge.meters +
          edge.sign * dot({ x: point.x - edge.point.x, z: point.z - edge.point.z }, edge.u);
        return {
          lakeId: arm.road.lakeId,
          side,
          junction: arm.road.meters,
          crossing: metersOf(exact.corner),
          tangent: metersOf(tangentPoint),
        };
      };
      corners.push({
        junctionId: junction.id,
        corner: exact.corner,
        center: exact.center,
        radius: CORNER_RADIUS_METERS,
        start: exact.start,
        end: exact.end,
        fromAngle,
        sweep,
        roads: [cornerRoad(a, sideA, edgeA, exact.start), cornerRoad(b, sideB, edgeB, exact.end)],
      });
    }
  }
  return corners;
}

let worldCorners: readonly JunctionCorner[] | undefined;

/** Every junction corner of the region's roads. */
export function junctionCorners(): readonly JunctionCorner[] {
  worldCorners ??= roadJunctions().flatMap(cornersOf);
  return worldCorners;
}

/** A span from two road meters in either order. */
function spanOf(a: number, b: number): RoadSpan {
  return { from: Math.min(a, b), to: Math.max(a, b) };
}

/** Spans sorted and joined where they overlap or lie closer than `join` meters apart. */
export function mergeSpans(spans: readonly RoadSpan[], join = 0): RoadSpan[] {
  const sorted = [...spans].sort((a, b) => a.from - b.from);
  const merged: RoadSpan[] = [];
  for (const span of sorted) {
    const last = merged.at(-1);
    if (last !== undefined && span.from <= last.to + join) {
      merged[merged.length - 1] = { from: last.from, to: Math.max(last.to, span.to) };
    } else {
      merged.push(span);
    }
  }
  return merged;
}

/** `[from, to]` without the `breaks`, leaving out pieces shorter than `MIN_PAINT_METERS`. */
export function paintBetween(from: number, to: number, breaks: readonly RoadSpan[]): RoadSpan[] {
  const painted: RoadSpan[] = [];
  let at = from;
  for (const gap of mergeSpans(breaks)) {
    if (gap.to <= at) continue;
    if (gap.from >= to) break;
    if (gap.from > at) painted.push({ from: at, to: gap.from });
    at = Math.max(at, gap.to);
  }
  if (at < to) painted.push({ from: at, to });
  return painted.filter((span) => span.to - span.from >= MIN_PAINT_METERS);
}

/** A lot's way in that may cross a road's shoulder: its surface and the ground it covers. */
export interface RoadWay {
  readonly kind: LotPaving['kind'];
  readonly outline: readonly GroundSpot[];
}

/** The ways in of the roadside lots: driveways, footpaths, forecourts, and farmyards. */
export function roadWays(): readonly RoadWay[] {
  return roadsideLots().flatMap((lot) =>
    lot.paving.map((paving) => ({ kind: paving.kind, outline: pavingOutline(paving) })),
  );
}

/** The ways in, bucketed on a grid for the probes along the roads. */
interface WayGrid {
  readonly cell: number;
  readonly cells: ReadonlyMap<string, readonly RoadWay[]>;
}

const GRID_CELL_METERS = 16;

function wayGrid(ways: readonly RoadWay[]): WayGrid {
  const cells = new Map<string, RoadWay[]>();
  for (const way of ways) {
    const xs = way.outline.map((point) => point.x);
    const zs = way.outline.map((point) => point.z);
    const minI = Math.floor(Math.min(...xs) / GRID_CELL_METERS);
    const maxI = Math.floor(Math.max(...xs) / GRID_CELL_METERS);
    const minJ = Math.floor(Math.min(...zs) / GRID_CELL_METERS);
    const maxJ = Math.floor(Math.max(...zs) / GRID_CELL_METERS);
    for (let i = minI; i <= maxI; i += 1) {
      for (let j = minJ; j <= maxJ; j += 1) {
        const key = `${i},${j}`;
        const list = cells.get(key);
        if (list === undefined) cells.set(key, [way]);
        else list.push(way);
      }
    }
  }
  return { cell: GRID_CELL_METERS, cells };
}

/** The way drawn on top at a point (the paving over the ways), or undefined off every way. */
function wayAt(grid: WayGrid, point: Place): RoadWay | undefined {
  const list = grid.cells.get(
    `${Math.floor(point.x / grid.cell)},${Math.floor(point.z / grid.cell)}`,
  );
  let top: RoadWay | undefined;
  for (const way of list ?? []) {
    if (distanceToOutline(way.outline, point.x, point.z) > 0) continue;
    if (top === undefined || WAY_LAYER[way.kind] > WAY_LAYER[top.kind]) top = way;
  }
  return top;
}

/**
 * Where the ways in cross each shoulder of a road, read along the middle of the shoulder: each
 * stretch in the surface of the way on top there. The ends are found to `WAY_END_METERS`.
 */
export function wayMouths(
  lakeId: LakeId,
  ways: readonly RoadWay[] = roadWays(),
): Record<Side, ShoulderSpan[]> {
  const grid = wayGrid(ways);
  const length = roadLength(lakeId);
  const shoulder = ROAD_SHOULDERS.asphalt;
  const mouths: Record<Side, ShoulderSpan[]> = { left: [], right: [] };
  for (const [side, sign] of [
    ['left', -1],
    ['right', 1],
  ] as const) {
    const probe = (meters: number) => {
      const pose = pointAlong(lakeId, meters);
      const right = rightOf(forwardOf(pose.heading));
      const offset = sign * (roadWidthAt(lakeId, meters) / 2 + shoulder / 2);
      return wayAt(grid, { x: pose.x + right.x * offset, z: pose.z + right.z * offset });
    };
    // Where the way under the probe changes between two road meters.
    const change = (from: number, to: number, before: RoadWay | undefined) => {
      let low = from;
      let high = to;
      while (high - low > WAY_END_METERS) {
        const middle = (low + high) / 2;
        if (probe(middle) === before) low = middle;
        else high = middle;
      }
      return (low + high) / 2;
    };
    let current = probe(0);
    let start = 0;
    let previous = 0;
    for (
      let meters = Math.min(length, WAY_STEP_METERS);
      ;
      meters = Math.min(length, meters + WAY_STEP_METERS)
    ) {
      const way = probe(meters);
      if (way !== current) {
        const at = change(previous, meters, current);
        if (current !== undefined) {
          mouths[side].push({
            from: start,
            to: at,
            color: WAY_COLORS[current.kind],
            detail: WAY_DETAILS[current.kind],
          });
        }
        current = way;
        start = at;
      }
      previous = meters;
      if (meters >= length) break;
    }
    if (current !== undefined) {
      mouths[side].push({
        from: start,
        to: length,
        color: WAY_COLORS[current.kind],
        detail: WAY_DETAILS[current.kind],
      });
    }
  }
  return mouths;
}

/** The paint of one road from the junctions and the ways in beside it. */
export function roadPaintOf(
  lakeId: LakeId,
  corners: readonly JunctionCorner[] = junctionCorners(),
  junctions: readonly Junction[] = roadJunctions(),
  ways: readonly RoadWay[] = roadWays(),
): RoadPaint {
  const length = roadLength(lakeId);
  // The edge lines break only where a junction's corner curve takes over.
  const lineBreaks: Record<Side, RoadSpan[]> = { left: [], right: [] };
  const paved: Record<Side, RoadSpan[]> = { left: [], right: [] };
  for (const corner of corners) {
    for (const road of corner.roads) {
      if (road.lakeId !== lakeId) continue;
      lineBreaks[road.side].push(spanOf(road.junction, road.tangent));
      paved[road.side].push(spanOf(road.junction, road.crossing));
    }
  }
  // The center line: none between a junction and its stop bars, solid on the approach.
  const centerBreaks: RoadSpan[] = [];
  const solid: RoadSpan[] = [];
  const stop: Record<Side, RoadSpan[]> = { left: [], right: [] };
  for (const junction of junctions) {
    for (const road of junction.roads) {
      if (road.lakeId !== lakeId) continue;
      const at = (meters: number) => road.meters + road.direction * meters;
      centerBreaks.push(spanOf(road.meters, at(STOP_BAR_FROM_METERS)));
      solid.push(spanOf(at(STOP_BAR_FROM_METERS), at(SOLID_APPROACH_TO_METERS)));
      // The lane into the junction: the left of a road leaving toward its lake, else the right.
      const side: Side = road.direction > 0 ? 'left' : 'right';
      stop[side].push(spanOf(at(STOP_BAR_FROM_METERS), at(STOP_BAR_FROM_METERS + STOP_BAR_METERS)));
    }
  }
  const dashes = centerDashes(0, length).flatMap((dash) =>
    paintBetween(dash.from, dash.to, [...centerBreaks, ...solid]),
  );
  return {
    edge: {
      left: paintBetween(0, length, lineBreaks.left),
      right: paintBetween(0, length, lineBreaks.right),
    },
    shoulder: wayMouths(lakeId, ways),
    paved: { left: mergeSpans(paved.left), right: mergeSpans(paved.right) },
    center: mergeSpans([...dashes, ...solid]),
    stop: { left: mergeSpans(stop.left), right: mergeSpans(stop.right) },
  };
}

const plans = new Map<LakeId, RoadPaint>();

/** The paint of every road of the region, built once per road. */
export const worldRoadPaint: RoadPaintPlan = (lakeId) => {
  let plan = plans.get(lakeId);
  if (plan === undefined) {
    plan = roadPaintOf(lakeId);
    plans.set(lakeId, plan);
  }
  return plan;
};

/** A point of a corner's curve `radius` from its center, `share` of the way along it. */
export function cornerArcPoint(corner: JunctionCorner, radius: number, share: number): Place {
  const angle = corner.fromAngle + corner.sweep * share;
  return {
    x: corner.center.x + Math.cos(angle) * radius,
    z: corner.center.z + Math.sin(angle) * radius,
  };
}

const LINEAR_ASPHALT: Rgb = linearOf(ROAD_COLORS.asphalt);
const LINEAR_LINE: Rgb = linearOf(ROAD_COLORS.line);

/**
 * The corner pieces of the junctions, in the road mesh's layout: the asphalt from where the two
 * edges meet out to the curve, and the edge line along the curve, `EDGE_LINE_METERS` wide on the
 * carriageway's side, as on the straight edges it joins. Each vertex lies `CORNER_LIFT` over the
 * highest ribbon under it (the shoulders and the edge strips the curve cuts across).
 */
export function buildCornerMesh(
  corners: readonly JunctionCorner[] = junctionCorners(),
  lakeIds: readonly LakeId[] = LAKE_IDS,
): RoadMesh {
  const positions: number[] = [];
  const colors: number[] = [];
  const normals: number[] = [];
  const surfaces: number[] = [];
  const lift = (point: Place) => ({
    x: point.x,
    y: Math.max(roadSurfaceHeight(point.x, point.z), ROAD_LIFT) + CORNER_LIFT,
    z: point.z,
  });
  const triangle = (
    p: { x: number; y: number; z: number },
    q: { x: number; y: number; z: number },
    r: { x: number; y: number; z: number },
    color: Rgb,
  ) => {
    let e1 = { x: q.x - p.x, y: q.y - p.y, z: q.z - p.z };
    let e2 = { x: r.x - p.x, y: r.y - p.y, z: r.z - p.z };
    let [b, c] = [q, r];
    // Wound to face up, as the ribbon's triangles.
    if (e1.z * e2.x - e1.x * e2.z < 0) {
      [b, c] = [r, q];
      [e1, e2] = [e2, e1];
    }
    const nx = e1.y * e2.z - e1.z * e2.y;
    const ny = e1.z * e2.x - e1.x * e2.z;
    const nz = e1.x * e2.y - e1.y * e2.x;
    const length = Math.hypot(nx, ny, nz) || 1;
    // Asphalt off every lane, painted on the curved line.
    const paint = color === LINEAR_LINE ? 1 : 0;
    for (const v of [p, b, c]) {
      positions.push(v.x, v.y, v.z);
      colors.push(color[0], color[1], color[2]);
      normals.push(nx / length, ny / length, nz / length);
      surfaces.push(ROAD_DETAIL_CODES.asphalt, OFF_LANE_ACROSS, 0, paint);
    }
  };
  for (const corner of corners) {
    if (!corner.roads.every((road) => lakeIds.includes(road.lakeId))) continue;
    const outer = corner.radius + EDGE_LINE_METERS;
    const arc = (radius: number) =>
      Array.from({ length: CORNER_ARC_STEPS + 1 }, (_, step) =>
        cornerArcPoint(corner, radius, step / CORNER_ARC_STEPS),
      );
    const outerArc = arc(outer);
    const innerArc = arc(corner.radius);
    // Rings from the corner point out to the curve's carriageway side.
    const rings = Array.from({ length: CORNER_RINGS + 1 }, (_, ring) =>
      outerArc.map((point) =>
        lift({
          x: corner.corner.x + (point.x - corner.corner.x) * (ring / CORNER_RINGS),
          z: corner.corner.z + (point.z - corner.corner.z) * (ring / CORNER_RINGS),
        }),
      ),
    );
    for (let ring = 0; ring < CORNER_RINGS; ring += 1) {
      const inside = rings[ring];
      const outside = rings[ring + 1];
      if (inside === undefined || outside === undefined) continue;
      for (let step = 0; step < CORNER_ARC_STEPS; step += 1) {
        const a = inside[step];
        const a1 = inside[step + 1];
        const b = outside[step];
        const b1 = outside[step + 1];
        if (a === undefined || a1 === undefined || b === undefined || b1 === undefined) continue;
        // The first ring meets in the corner point: one triangle per step.
        if (ring > 0) triangle(a, a1, b, LINEAR_ASPHALT);
        triangle(a1, b1, b, LINEAR_ASPHALT);
      }
    }
    // The edge line along the curve, running on a few centimeters over each straight line it
    // joins, so no seam shows between them.
    const along = (from: Place, to: Place): Place => {
      const length = Math.hypot(to.x - from.x, to.z - from.z) || 1;
      return { x: (to.x - from.x) / length, z: (to.z - from.z) / length };
    };
    const intoA = along(corner.corner, corner.start);
    const intoB = along(corner.corner, corner.end);
    const reach = (point: Place | undefined, u: Place): Place[] =>
      point === undefined
        ? []
        : [{ x: point.x + u.x * LINE_OVERLAP_METERS, z: point.z + u.z * LINE_OVERLAP_METERS }];
    const lineOuter = [
      ...reach(outerArc[0], intoA),
      ...outerArc,
      ...reach(outerArc.at(-1), intoB),
    ].map(lift);
    const lineInner = [
      ...reach(innerArc[0], intoA),
      ...innerArc,
      ...reach(innerArc.at(-1), intoB),
    ].map(lift);
    for (let step = 0; step < lineOuter.length - 1; step += 1) {
      const a = lineOuter[step];
      const a1 = lineOuter[step + 1];
      const b = lineInner[step];
      const b1 = lineInner[step + 1];
      if (a === undefined || a1 === undefined || b === undefined || b1 === undefined) continue;
      triangle(a, a1, b, LINEAR_LINE);
      triangle(a1, b1, b, LINEAR_LINE);
    }
  }
  return {
    positions: Float32Array.from(positions),
    normals: Float32Array.from(normals),
    colors: Float32Array.from(colors),
    surface: Float32Array.from(surfaces),
  };
}
