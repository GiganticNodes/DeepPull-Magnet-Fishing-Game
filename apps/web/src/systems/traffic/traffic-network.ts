import { LAKE_IDS, type LakeId } from '@deeppull/game-data';

import { SETTLEMENTS } from '../placement/settlements.ts';
import {
  TOWN_RADIUS_METERS,
  areaAt,
  headingOf,
  pointAlong,
  roadLength,
  roadOf,
  type Place,
} from '../world-layout.ts';
import { TRAFFIC_CAR_SPECS } from './car-models.ts';
import { footprintGap, type Footprint } from './footprint.ts';

/**
 * The lanes the ambient traffic drives (presentation only, off chain): two lanes on every road
 * of the region, one each way, keeping to the right (the vehicles are left hand drive), and the
 * links across the town junction from the lane of every road into the lane of every other road.
 * A lane runs from the junction's stop line out to a turning point short of the lake's area,
 * where a car turns around in a few legs (`k-turn.ts`) and comes back on the other lane. Where
 * the road is too narrow for two cars side by side (the old bridge) both lanes run down the
 * middle: a single lane stretch, taken by one direction at a time. Each point of a lane carries
 * the speed a car may drive there: slower in Town and the settlements, slower again in bends.
 *
 * Built from the same center lines as the roads and the minimap's route search
 * (`world-layout.ts`, `navigation/road-graph.ts`). Pure and deterministic.
 */

/** Where the lanes stop at the junction, in meters from its middle: the stop line. */
export const STOP_LINE_METERS = 10;
/** Lane points are this far apart, in meters. */
const LANE_SPACING_METERS = 4;
/** Link points across the junction are about this far apart, in meters. */
const LINK_SPACING_METERS = 1;
/** A road at least this wide holds two lanes. */
export const TWO_LANE_WIDTH_METERS = 6;
/** Two lanes merge into one over this stretch before a narrow span, in meters. */
const MERGE_RAMP_METERS = 30;
/** A lane closer than this to the center line is a single lane stretch, in meters. */
export const SINGLE_LANE_OFFSET_METERS = 1.25;
/** The lanes turn back this far short of a lake's area, in meters. */
const LAKE_TURN_MARGIN_METERS = 20;
/** The lanes turn back this far short of where a road narrows for good, in meters. */
const NARROW_TURN_MARGIN_METERS = 12;
/** Speed limits in meters per second: Town, a settlement, the open road, a single lane. */
export const SPEED_LIMITS = { town: 8.3, settlement: 11.1, open: 15.3, single: 5.5 } as const;
/** The sideways acceleration a car takes in a bend, m/s²: it sets the speed in curves. */
export const BEND_ACCELERATION = 2.2;
/** A settlement's speed limit starts this far before it, in meters. */
const SETTLEMENT_MARGIN_METERS = 20;
/**
 * Two links conflict (one car at a time between them) when the body of the largest traffic car
 * anywhere on one comes this close to its body anywhere on the other, in meters: room for the
 * steering error of both cars (bug 88; before, only the center lines were compared, 2.6 m apart,
 * and two vans turning left from opposite roads met in the middle).
 */
const CONFLICT_MARGIN_METERS = 0.5;
/** The footprint a link reserves: the longest and the widest traffic car, in meters. */
const RESERVED_HALF_LENGTH = Math.max(
  ...Object.values(TRAFFIC_CAR_SPECS).map((spec) => spec.halfLength),
);
const RESERVED_HALF_WIDTH = Math.max(
  ...Object.values(TRAFFIC_CAR_SPECS).map((spec) => spec.halfWidth),
);
/** The reserved footprint is laid along a link this many meters apart. */
const SWEEP_STEP_METERS = 0.5;

export type EdgeKind = 'lane' | 'link';

/** One path of the network: a lane along a road, or a link across the junction. */
export interface TrafficEdge {
  readonly id: number;
  readonly kind: EdgeKind;
  /** The road of a lane; for a link, the road it leads into. */
  readonly lakeId: LakeId;
  /** A lane away from the junction (toward the lake); false for the lane back and for links. */
  readonly outbound: boolean;
  readonly xs: Float64Array;
  readonly zs: Float64Array;
  /** Meters along the edge at each point. */
  readonly along: Float64Array;
  readonly length: number;
  /** Speed limit at each point, m/s, bends included. */
  readonly limits: Float64Array;
  /** Distance of each point from the road's center line (0 on a single lane stretch). */
  readonly offsets: Float64Array;
  /** Road meters (from the junction) of each point of a lane; NaN on a link. */
  readonly roadMeters: Float64Array;
  /** The edges a car may take at the end of this one (empty at a turning point). */
  readonly next: readonly number[];
  /** What waits at the end: the stop line, a turning point, or another edge. */
  readonly end: 'junction' | 'turnaround' | 'edge';
  /** The other lane of the same road (for a lane), -1 for a link. */
  readonly opposite: number;
  /** The single lane stretch on a lane, in meters along it, if the lane has one. */
  readonly zone: LaneZone | undefined;
}

/** Where a lane runs through a single lane stretch, in meters along the lane. */
export interface LaneZone {
  /** Index of the stretch in `TrafficNetwork.zones`. */
  readonly index: number;
  readonly start: number;
  readonly end: number;
}

/** A stretch of a road that holds one lane only, in road meters. */
export interface SingleLaneZone {
  readonly lakeId: LakeId;
  readonly start: number;
  readonly end: number;
}

export interface TrafficNetwork {
  readonly edges: readonly TrafficEdge[];
  /** The outbound and inbound lane of each road, by `LakeId - 1`. */
  readonly lanes: readonly { readonly out: number; readonly back: number }[];
  /** The links across the junction. */
  readonly links: readonly number[];
  /** `conflicts[a][b]` for two link ids: they cannot be driven at once. */
  readonly conflicts: ReadonlyMap<number, ReadonlySet<number>>;
  readonly zones: readonly SingleLaneZone[];
  /** Road meters where each road's lanes end (the turning point), by `LakeId - 1`. */
  readonly turnMeters: readonly number[];
  /** The middle of the junction. */
  readonly junction: Place;
}

function rightOf(heading: number): Place {
  return { x: -Math.cos(heading), z: Math.sin(heading) };
}

/** Width of a road at `meters`, from its center line points. */
export function roadWidthAt(lakeId: LakeId, meters: number): number {
  const road = roadOf(lakeId);
  let low = 0;
  let high = road.length - 1;
  while (high - low > 1) {
    const middle = (low + high) >> 1;
    if ((road[middle]?.meters ?? 0) <= meters) low = middle;
    else high = middle;
  }
  const a = road[low];
  const b = road[high];
  if (a === undefined || b === undefined) return 0;
  const span = b.meters - a.meters;
  const share = span <= 0 ? 0 : Math.min(1, Math.max(0, (meters - a.meters) / span));
  return a.width + (b.width - a.width) * share;
}

/** The full lane offset of a two lane road: the middle of the right half. */
function fullOffset(width: number): number {
  return width / 4;
}

/**
 * Where the lanes of a road end: short of the lake's area, and short of where the road narrows
 * for good (the forest track), so a car turns around on a road wide enough for it.
 */
export function laneEndMeters(lakeId: LakeId): number {
  const length = roadLength(lakeId);
  let end = length;
  for (let meters = STOP_LINE_METERS; meters <= length; meters += 2) {
    const point = pointAlong(lakeId, meters);
    if (areaAt(point.x, point.z) === lakeId) {
      end = meters - LAKE_TURN_MARGIN_METERS;
      break;
    }
  }
  // A road that narrows and stays narrow to its lake (not a bridge): turn back before it.
  for (let meters = STOP_LINE_METERS; meters <= end; meters += 2) {
    if (roadWidthAt(lakeId, meters) >= TWO_LANE_WIDTH_METERS + 0.6) continue;
    let widensAgain = false;
    for (let ahead = meters; ahead <= Math.min(end, meters + 120); ahead += 4) {
      if (roadWidthAt(lakeId, ahead) >= TWO_LANE_WIDTH_METERS + 0.6) widensAgain = true;
    }
    if (!widensAgain) return meters - NARROW_TURN_MARGIN_METERS;
  }
  return end;
}

/** The lane offset at `meters`: full on a wide road, merged to the middle over a narrow span. */
function laneOffset(lakeId: LakeId, meters: number, end: number): number {
  let offset = fullOffset(roadWidthAt(lakeId, meters));
  for (let probe = meters - MERGE_RAMP_METERS; probe <= meters + MERGE_RAMP_METERS; probe += 2) {
    // Past the lane's end the road may narrow for good: the lanes turn back before that.
    if (probe < 0 || probe > end) continue;
    if (roadWidthAt(lakeId, probe) >= TWO_LANE_WIDTH_METERS) continue;
    const share = Math.abs(probe - meters) / MERGE_RAMP_METERS;
    offset = Math.min(offset, fullOffset(TWO_LANE_WIDTH_METERS + 1) * share);
  }
  return offset;
}

/** The speed limit of a road at `meters` before bends are counted. */
function baseLimit(lakeId: LakeId, meters: number, offset: number): number {
  if (offset < SINGLE_LANE_OFFSET_METERS) return SPEED_LIMITS.single;
  if (meters < TOWN_RADIUS_METERS) return SPEED_LIMITS.town;
  const settled = SETTLEMENTS.some(
    (settlement) =>
      settlement.lakeId === lakeId &&
      meters >= settlement.from - SETTLEMENT_MARGIN_METERS &&
      meters <= settlement.to + SETTLEMENT_MARGIN_METERS,
  );
  return settled ? SPEED_LIMITS.settlement : SPEED_LIMITS.open;
}

/** Meters along a line of points. */
function alongOf(xs: Float64Array, zs: Float64Array): Float64Array {
  const along = new Float64Array(xs.length);
  for (let index = 1; index < xs.length; index += 1) {
    along[index] =
      (along[index - 1] ?? 0) +
      Math.hypot((xs[index] ?? 0) - (xs[index - 1] ?? 0), (zs[index] ?? 0) - (zs[index - 1] ?? 0));
  }
  return along;
}

/**
 * The bend limit of every point: the speed at which the turn of the path there takes
 * `BEND_ACCELERATION` sideways, from the heading change over the neighboring points.
 */
function bendLimits(xs: Float64Array, zs: Float64Array, along: Float64Array, limits: Float64Array) {
  const count = xs.length;
  for (let index = 1; index < count - 1; index += 1) {
    const h0 = headingOf(
      (xs[index] ?? 0) - (xs[index - 1] ?? 0),
      (zs[index] ?? 0) - (zs[index - 1] ?? 0),
    );
    const h1 = headingOf(
      (xs[index + 1] ?? 0) - (xs[index] ?? 0),
      (zs[index + 1] ?? 0) - (zs[index] ?? 0),
    );
    let turn = Math.abs(h1 - h0);
    if (turn > Math.PI) turn = Math.PI * 2 - turn;
    const span = ((along[index + 1] ?? 0) - (along[index - 1] ?? 0)) / 2;
    if (turn < 1e-6 || span <= 0) continue;
    const radius = span / turn;
    const bend = Math.sqrt(BEND_ACCELERATION * radius);
    limits[index] = Math.min(limits[index] ?? bend, bend);
  }
}

interface LaneDraft {
  readonly lakeId: LakeId;
  readonly outbound: boolean;
  readonly xs: Float64Array;
  readonly zs: Float64Array;
  readonly offsets: Float64Array;
  readonly roadMeters: Float64Array;
  readonly limits: Float64Array;
}

function buildLane(lakeId: LakeId, outbound: boolean, end: number): LaneDraft {
  const meters: number[] = [];
  for (let at = STOP_LINE_METERS; at < end; at += LANE_SPACING_METERS) meters.push(at);
  meters.push(end);
  if (!outbound) meters.reverse();
  const count = meters.length;
  const xs = new Float64Array(count);
  const zs = new Float64Array(count);
  const offsets = new Float64Array(count);
  const roadMeters = new Float64Array(count);
  const limits = new Float64Array(count);
  meters.forEach((at, index) => {
    const pose = pointAlong(lakeId, at);
    const offset = laneOffset(lakeId, at, end);
    const right = rightOf(pose.heading);
    const side = outbound ? 1 : -1;
    xs[index] = pose.x + right.x * offset * side;
    zs[index] = pose.z + right.z * offset * side;
    offsets[index] = offset;
    roadMeters[index] = at;
    limits[index] = baseLimit(lakeId, at, offset);
  });
  return { lakeId, outbound, xs, zs, offsets, roadMeters, limits };
}

/** A quadratic Bezier from `a` to `c` with the control point `b`, at about `spacing` meters. */
function bezier(a: Place, b: Place, c: Place, spacing: number): { xs: number[]; zs: number[] } {
  const rough = Math.hypot(b.x - a.x, b.z - a.z) + Math.hypot(c.x - b.x, c.z - b.z);
  const steps = Math.max(2, Math.ceil(rough / spacing));
  const xs: number[] = [];
  const zs: number[] = [];
  for (let step = 0; step <= steps; step += 1) {
    const t = step / steps;
    const u = 1 - t;
    xs.push(u * u * a.x + 2 * u * t * b.x + t * t * c.x);
    zs.push(u * u * a.z + 2 * u * t * b.z + t * t * c.z);
  }
  return { xs, zs };
}

/** Where two lines meet (a point and a direction each), or undefined for parallel lines. */
function meet(a: Place, da: Place, b: Place, db: Place): Place | undefined {
  const cross = da.x * db.z - da.z * db.x;
  if (Math.abs(cross) < 0.2) return undefined;
  const t = ((b.x - a.x) * db.z - (b.z - a.z) * db.x) / cross;
  return { x: a.x + da.x * t, z: a.z + da.z * t };
}

function lastDirection(lane: LaneDraft): Place {
  const n = lane.xs.length;
  const dx = (lane.xs[n - 1] ?? 0) - (lane.xs[n - 2] ?? 0);
  const dz = (lane.zs[n - 1] ?? 0) - (lane.zs[n - 2] ?? 0);
  const length = Math.hypot(dx, dz) || 1;
  return { x: dx / length, z: dz / length };
}

function firstDirection(lane: LaneDraft): Place {
  const dx = (lane.xs[1] ?? 0) - (lane.xs[0] ?? 0);
  const dz = (lane.zs[1] ?? 0) - (lane.zs[0] ?? 0);
  const length = Math.hypot(dx, dz) || 1;
  return { x: dx / length, z: dz / length };
}

function single(zone: { start: number; end: number } | undefined, meters: number): boolean {
  return zone !== undefined && meters >= zone.start && meters <= zone.end;
}

/**
 * The footprint the largest traffic car covers along a link: its body laid every
 * `SWEEP_STEP_METERS` with its middle on the link, facing along it.
 */
export function sweptFootprints(edge: TrafficEdge): Footprint[] {
  const bodies: Footprint[] = [];
  const point = createEdgePoint();
  const steps = Math.max(1, Math.ceil(edge.length / SWEEP_STEP_METERS));
  for (let step = 0; step <= steps; step += 1) {
    pointOnEdge(edge, (edge.length * step) / steps, point, point.segment);
    bodies.push({
      x: point.x,
      z: point.z,
      heading: point.heading,
      halfLength: RESERVED_HALF_LENGTH,
      halfWidth: RESERVED_HALF_WIDTH,
    });
  }
  return bodies;
}

function buildNetwork(): TrafficNetwork {
  type Draft = Omit<TrafficEdge, 'id' | 'along' | 'length' | 'next' | 'opposite' | 'zone'> & {
    next: number[];
    opposite: number;
  };
  const drafts: Draft[] = [];
  const lanes: { out: number; back: number }[] = [];
  const turnMeters: number[] = [];
  const zones: SingleLaneZone[] = [];

  for (const lakeId of LAKE_IDS) {
    const end = laneEndMeters(lakeId);
    turnMeters.push(end);
    const out = buildLane(lakeId, true, end);
    const back = buildLane(lakeId, false, end);
    // The single lane stretches of the road, from the outbound lane's offsets.
    let zone: { start: number; end: number } | undefined;
    for (let index = 0; index < out.offsets.length; index += 1) {
      const meters = out.roadMeters[index] ?? 0;
      if ((out.offsets[index] ?? 0) < SINGLE_LANE_OFFSET_METERS) {
        if (zone === undefined) zone = { start: meters, end: meters };
        else zone.end = meters;
      } else if (zone !== undefined) {
        zones.push({ lakeId, ...zone });
        zone = undefined;
      }
    }
    if (zone !== undefined) zones.push({ lakeId, ...zone });
    for (const lane of [out, back]) {
      const roadZone = zones.find((candidate) => candidate.lakeId === lakeId);
      for (let index = 0; index < lane.limits.length; index += 1) {
        if (single(roadZone, lane.roadMeters[index] ?? 0)) {
          lane.limits[index] = Math.min(lane.limits[index] ?? 0, SPEED_LIMITS.single);
        }
      }
    }
    const outId = drafts.length;
    drafts.push({ kind: 'lane', end: 'turnaround', next: [], opposite: outId + 1, ...out });
    drafts.push({ kind: 'lane', end: 'junction', next: [], opposite: outId, ...back });
    lanes.push({ out: outId, back: outId + 1 });
  }

  // Links across the junction: from the lane back of every road into the lane out of another.
  const links: number[] = [];
  for (const [fromIndex, from] of LAKE_IDS.entries()) {
    const backId = lanes[fromIndex]?.back ?? 0;
    const back = drafts[backId];
    if (back === undefined) continue;
    for (const [toIndex, to] of LAKE_IDS.entries()) {
      if (to === from) continue;
      const outId = lanes[toIndex]?.out ?? 0;
      const out = drafts[outId];
      if (out === undefined) continue;
      const a = { x: back.xs[back.xs.length - 1] ?? 0, z: back.zs[back.zs.length - 1] ?? 0 };
      const c = { x: out.xs[0] ?? 0, z: out.zs[0] ?? 0 };
      const control = meet(a, lastDirection(back), c, firstDirection(out)) ?? {
        x: (a.x + c.x) / 2,
        z: (a.z + c.z) / 2,
      };
      const curve = bezier(a, control, c, LINK_SPACING_METERS);
      const count = curve.xs.length;
      const linkId = drafts.length;
      drafts.push({
        kind: 'link',
        lakeId: to,
        outbound: false,
        xs: Float64Array.from(curve.xs),
        zs: Float64Array.from(curve.zs),
        offsets: new Float64Array(count),
        roadMeters: new Float64Array(count).fill(Number.NaN),
        limits: new Float64Array(count).fill(SPEED_LIMITS.town),
        end: 'edge',
        next: [outId],
        opposite: -1,
      });
      back.next.push(linkId);
      links.push(linkId);
    }
  }

  const edges: TrafficEdge[] = drafts.map((draft, id) => {
    const along = alongOf(draft.xs, draft.zs);
    bendLimits(draft.xs, draft.zs, along, draft.limits);
    return { ...draft, id, along, length: along[along.length - 1] ?? 0, zone: undefined };
  });
  // Each lane's stretch of its road's single lane zone, in meters along the lane.
  for (const [index, edge] of edges.entries()) {
    if (edge.kind !== 'lane') continue;
    const zoneIndex = zones.findIndex((zone) => zone.lakeId === edge.lakeId);
    const zone = zones[zoneIndex];
    if (zone === undefined) continue;
    let start = Infinity;
    let end = -Infinity;
    for (let point = 0; point < edge.roadMeters.length; point += 1) {
      if (!single(zone, edge.roadMeters[point] ?? 0)) continue;
      start = Math.min(start, edge.along[point] ?? 0);
      end = Math.max(end, edge.along[point] ?? 0);
    }
    if (start <= end) edges[index] = { ...edge, zone: { index: zoneIndex, start, end } };
  }

  // Links whose swept bodies cross or merge conflict; links from the same lane follow one another
  // anyway.
  const swept = new Map<number, Footprint[]>();
  for (const id of links) {
    const edge = edges[id];
    if (edge !== undefined) swept.set(id, sweptFootprints(edge));
  }
  const conflicts = new Map<number, Set<number>>();
  for (const a of links) conflicts.set(a, new Set());
  for (const [i, a] of links.entries()) {
    for (const b of links.slice(i + 1)) {
      const edgeA = edges[a];
      const edgeB = edges[b];
      if (edgeA === undefined || edgeB === undefined) continue;
      const sameStart =
        Math.hypot(
          (edgeA.xs[0] ?? 0) - (edgeB.xs[0] ?? 0),
          (edgeA.zs[0] ?? 0) - (edgeB.zs[0] ?? 0),
        ) < 0.5;
      if (sameStart) continue;
      const bodiesB = swept.get(b) ?? [];
      const close = (swept.get(a) ?? []).some((bodyA) =>
        bodiesB.some((bodyB) => footprintGap(bodyA, bodyB) < CONFLICT_MARGIN_METERS),
      );
      if (close) {
        conflicts.get(a)?.add(b);
        conflicts.get(b)?.add(a);
      }
    }
  }

  return { edges, lanes, links, conflicts, zones, turnMeters, junction: { x: 0, z: 0 } };
}

let network: TrafficNetwork | undefined;

/** The traffic network of the region. Built once. */
export function trafficNetwork(): TrafficNetwork {
  network ??= buildNetwork();
  return network;
}

/** A point on an edge and the way it runs there. */
export interface EdgePoint {
  x: number;
  z: number;
  heading: number;
  /** Index of the segment the point lies on. */
  segment: number;
}

export function createEdgePoint(): EdgePoint {
  return { x: 0, z: 0, heading: 0, segment: 0 };
}

/** Index of the segment of `edge` that holds `s` meters (clamped to the edge). */
export function segmentAt(edge: TrafficEdge, s: number, hint = 0): number {
  const last = edge.along.length - 2;
  let index = Math.min(Math.max(hint, 0), last);
  while (index > 0 && (edge.along[index] ?? 0) > s) index -= 1;
  while (index < last && (edge.along[index + 1] ?? 0) <= s) index += 1;
  return index;
}

/** The point `s` meters along `edge`, clamped to its ends. Written into `out`. */
export function pointOnEdge(edge: TrafficEdge, s: number, out: EdgePoint, hint = 0): EdgePoint {
  const index = segmentAt(edge, s, hint);
  const ax = edge.xs[index] ?? 0;
  const az = edge.zs[index] ?? 0;
  const bx = edge.xs[index + 1] ?? ax;
  const bz = edge.zs[index + 1] ?? az;
  const from = edge.along[index] ?? 0;
  const span = (edge.along[index + 1] ?? from) - from;
  const share = span <= 0 ? 0 : Math.min(1, Math.max(0, (s - from) / span));
  out.x = ax + (bx - ax) * share;
  out.z = az + (bz - az) * share;
  out.heading = headingOf(bx - ax, bz - az);
  out.segment = index;
  return out;
}

/** A value of the points of an edge (its limits, offsets) at `s` meters, interpolated. */
export function valueOnEdge(edge: TrafficEdge, values: Float64Array, s: number, hint = 0): number {
  const index = segmentAt(edge, s, hint);
  const from = edge.along[index] ?? 0;
  const span = (edge.along[index + 1] ?? from) - from;
  const share = span <= 0 ? 0 : Math.min(1, Math.max(0, (s - from) / span));
  const a = values[index] ?? 0;
  return a + ((values[index + 1] ?? a) - a) * share;
}

/** Where a point lies along an edge: meters along it and meters to its left (negative: right). */
export interface EdgeProjection {
  s: number;
  lateral: number;
  segment: number;
}

export function createProjection(): EdgeProjection {
  return { s: 0, lateral: 0, segment: 0 };
}

/**
 * Projects a point onto `edge`, searching the segments around `hint` (a few to either side, a
 * car moves little in one frame) or every segment with `hint` of -1. Written into `out`.
 */
export function projectOnEdge(
  edge: TrafficEdge,
  x: number,
  z: number,
  out: EdgeProjection,
  hint = -1,
): EdgeProjection {
  const last = edge.xs.length - 2;
  const from = hint < 0 ? 0 : Math.max(0, hint - 3);
  const to = hint < 0 ? last : Math.min(last, hint + 3);
  let best = Infinity;
  for (let index = from; index <= to; index += 1) {
    const ax = edge.xs[index] ?? 0;
    const az = edge.zs[index] ?? 0;
    const dx = (edge.xs[index + 1] ?? ax) - ax;
    const dz = (edge.zs[index + 1] ?? az) - az;
    const lengthSquared = dx * dx + dz * dz;
    let share = lengthSquared === 0 ? 0 : ((x - ax) * dx + (z - az) * dz) / lengthSquared;
    // Past the first or last point the line goes on straight, so a car beyond an end still
    // measures how far beyond it is.
    if (index > 0) share = Math.max(0, share);
    if (index < last) share = Math.min(1, share);
    const px = ax + dx * share;
    const pz = az + dz * share;
    const distance = Math.hypot(x - px, z - pz);
    if (distance < best) {
      best = distance;
      const length = Math.sqrt(lengthSquared);
      out.s = (edge.along[index] ?? 0) + share * length;
      // The left of the edge's direction is +X when it runs along +Z.
      const cross = dz * (x - ax) - dx * (z - az);
      out.lateral = length === 0 ? 0 : cross / length;
      out.segment = index;
    }
  }
  return out;
}

/** The single lane zone of a road that holds `meters`, or undefined. */
export function zoneAt(lakeId: LakeId, meters: number): SingleLaneZone | undefined {
  return trafficNetwork().zones.find(
    (zone) => zone.lakeId === lakeId && meters >= zone.start && meters <= zone.end,
  );
}
