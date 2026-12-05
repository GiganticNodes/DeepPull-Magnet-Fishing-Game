import {
  BRIDGE_ROAD_METERS,
  CREEK_TOWARD_METERS,
  GRID_SIZE,
  LAKE_AREA_RADIUS_METERS,
  LAKE_CELL_METERS,
  LAKE_IDS,
  LAKE_SIZE_METERS,
  LANDING_TO_SHORE_METERS,
  NARROW_ROAD_LAKES,
  NARROW_ROAD_METERS,
  WATER_LEVEL,
  WIDE_ROAD_METERS,
  forLake,
  lakeById,
  type LakeId,
  type LocationId,
  type PerLake,
} from '@deeppull/game-data';

import { GRADED_BLEND_METERS, GRADED_DEPTH_METERS, SETTLEMENTS } from './placement/settlements.ts';

/**
 * The numbers the region shares with the fishing locations and the asset pipeline live in
 * `@deeppull/game-data`: the lake area radius, the fishing grid, the water level, the landing,
 * and the road widths.
 */
export {
  BRIDGE_ROAD_METERS,
  LAKE_AREA_RADIUS_METERS,
  LAKE_CELL_METERS,
  LAKE_SIZE_METERS,
  NARROW_ROAD_METERS,
  WATER_LEVEL,
  WIDE_ROAD_METERS,
} from '@deeppull/game-data';

/**
 * The region of the open world (PRD 5.1, open world plan ruling 1), in meters.
 *
 * Town lies at the origin, and its junction is where every road starts. Each lake lies at the
 * end of its own road, and the road is exactly as long as the lake's `distanceMeters`, so a
 * drive in the world covers the distance the contract charges for. The region lies in the XZ
 * plane with Y up; north is -Z.
 *
 * A heading is a yaw in radians around +Y. An object with `rotation.y = heading` has its local
 * +Z axis along the heading, which is the way glTF models face. Heading 0 points to +Z.
 *
 * Everything here is pure and deterministic: every client builds the same roads, areas, and
 * terrain. Nothing here knows anything about the lakebed.
 */

/** A point on the ground. */
export interface Place {
  readonly x: number;
  readonly z: number;
}

/** A point on the ground and the way something there faces. */
export interface Pose extends Place {
  readonly heading: number;
}

/** A point of a road's center line. */
export interface RoadPoint extends Place {
  /** Width of the road surface here, in meters. */
  readonly width: number;
  /** Distance along the road from the town junction, in meters. */
  readonly meters: number;
}

/** A stretch of a road, in meters from the town junction. */
export interface RoadSpan {
  readonly start: number;
  readonly end: number;
}

/** Where a lake lies and how its fishing grid sits on the water. */
export interface LakeSite {
  readonly lakeId: LakeId;
  /** Center of the water and of the lake area: `placeOf(lakeId)`. */
  readonly center: Place;
  /** From the near shore toward the far shore. Row 11 of the grid is the near shore. */
  readonly heading: number;
  /** Side of the square water in meters. The 12 by 12 fishing grid fills it exactly. */
  readonly size: number;
  readonly cellMeters: number;
  /** Height of the water surface. */
  readonly waterLevel: number;
  /** The end of the road: vehicles stop here, facing the water. */
  readonly landing: Pose;
  /** Where the angler stands to cast: the middle of the near shore, facing the water. */
  readonly fishingSpot: Pose;
}

export interface RegionBounds {
  readonly minX: number;
  readonly maxX: number;
  readonly minZ: number;
  readonly maxZ: number;
}

/** Radius of the flat Town area around the junction. */
export const TOWN_RADIUS_METERS = 120;

/** From the near shore to where the angler stands. */
const SPOT_FROM_SHORE_METERS = 2;

/** Spacing of the samples of a road's center line, before it is scaled to its length. */
const SAMPLE_METERS = 6;
/** Over this stretch the Forest Lake road narrows as it leaves Town. */
const NARROWING_METERS = 30;

/** The bridge: 40 meters of the Village Pond road, about halfway (PRD 5.1). */
const BRIDGE_LAKE: LakeId = 1;
const BRIDGE_SPAN: RoadSpan = { start: 372, end: 412 };

/** Free land kept around the roads and lakes at the edge of the region. */
const REGION_MARGIN_METERS = 250;

/**
 * The center line of each road as control points, junction first, in lake order. A smooth
 * curve runs through them and is then scaled so that its length is the lake's distance. Each
 * road leaves the junction straight in its own direction: Village Pond north, Forest Lake
 * east, City River south, Quarry Lake west, where it climbs into the hills in long bends.
 */
const ROAD_SHAPES: PerLake<readonly (readonly [number, number])[]> = [
  [
    [0, 0],
    [0, -130],
    [70, -300],
    [40, -470],
    [-60, -600],
    [-40, -720],
  ],
  [
    [0, 0],
    [140, 0],
    [320, -80],
    [480, -260],
    [560, -480],
    [720, -640],
    [820, -860],
    [980, -1000],
  ],
  [
    [0, 0],
    [0, 140],
    [-80, 320],
    [-40, 520],
    [80, 700],
    [60, 900],
    [-20, 1080],
  ],
  [
    [0, 0],
    [-140, 0],
    [-330, 70],
    [-520, 10],
    [-700, 140],
    [-880, 80],
    [-1040, 230],
    [-1200, 170],
    [-1330, 330],
    [-1250, 520],
    [-1380, 680],
    [-1300, 860],
    [-1420, 1000],
  ],
];

// Small math helpers.

function clamp(value: number, min: number, max: number): number {
  return value < min ? min : value > max ? max : value;
}

function smoothstep(edge0: number, edge1: number, value: number): number {
  const t = clamp((value - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

function lerp(from: number, to: number, t: number): number {
  return from + (to - from) * t;
}

/** The unit vector a heading points along. */
export function forwardOf(heading: number): Place {
  return { x: Math.sin(heading), z: Math.cos(heading) };
}

/** The heading that points along a direction, in (-PI, PI]. */
export function headingOf(dx: number, dz: number): number {
  return Math.atan2(dx, dz);
}

/** The same heading in (-PI, PI]. */
function normalizeHeading(heading: number): number {
  return headingOf(Math.sin(heading), Math.cos(heading));
}

/** The unit vector to the right of a heading, as seen by someone facing along it. */
function rightOf(heading: number): Place {
  const forward = forwardOf(heading);
  return { x: -forward.z, z: forward.x };
}

// Roads.

type Point2 = readonly [number, number];

/** One coordinate of a centripetal Catmull-Rom span between `p1` and `p2`. */
function catmullRom(p0: Point2, p1: Point2, p2: Point2, p3: Point2, share: number): Point2 {
  const knot = (a: Point2, b: Point2) =>
    Math.max(Math.hypot(b[0] - a[0], b[1] - a[1]) ** 0.5, 1e-6);
  const t0 = 0;
  const t1 = t0 + knot(p0, p1);
  const t2 = t1 + knot(p1, p2);
  const t3 = t2 + knot(p2, p3);
  const t = lerp(t1, t2, share);
  const mix = (a: Point2, b: Point2, ta: number, tb: number): Point2 => {
    const wa = (tb - t) / (tb - ta);
    const wb = (t - ta) / (tb - ta);
    return [a[0] * wa + b[0] * wb, a[1] * wa + b[1] * wb];
  };
  const a1 = mix(p0, p1, t0, t1);
  const a2 = mix(p1, p2, t1, t2);
  const a3 = mix(p2, p3, t2, t3);
  const b1 = mix(a1, a2, t0, t2);
  const b2 = mix(a2, a3, t1, t3);
  return mix(b1, b2, t1, t2);
}

/** A smooth curve through the control points, sampled every few meters. */
function sampleCurve(shape: readonly Point2[]): Point2[] {
  const at = (index: number): Point2 => {
    const first = shape[0];
    const last = shape[shape.length - 1];
    if (first === undefined || last === undefined) throw new RangeError('A road needs points.');
    if (index < 0) {
      const next = shape[1] ?? first;
      return [2 * first[0] - next[0], 2 * first[1] - next[1]];
    }
    if (index >= shape.length) {
      const before = shape[shape.length - 2] ?? last;
      return [2 * last[0] - before[0], 2 * last[1] - before[1]];
    }
    return shape[index] ?? last;
  };
  const samples: Point2[] = [];
  for (let span = 0; span < shape.length - 1; span += 1) {
    const p1 = at(span);
    const p2 = at(span + 1);
    const steps = Math.max(4, Math.ceil(Math.hypot(p2[0] - p1[0], p2[1] - p1[1]) / SAMPLE_METERS));
    for (let step = 0; step < steps; step += 1) {
      samples.push(catmullRom(at(span - 1), p1, p2, at(span + 2), step / steps));
    }
  }
  samples.push(at(shape.length - 1));
  return samples;
}

function widthAt(lakeId: LakeId, meters: number): number {
  const bridge = bridgeOf(lakeId);
  if (bridge !== undefined && meters >= bridge.start && meters <= bridge.end) {
    return BRIDGE_ROAD_METERS;
  }
  if (!NARROW_ROAD_LAKES.has(lakeId)) return WIDE_ROAD_METERS;
  const half = NARROWING_METERS / 2;
  const share = smoothstep(TOWN_RADIUS_METERS - half, TOWN_RADIUS_METERS + half, meters);
  return lerp(WIDE_ROAD_METERS, NARROW_ROAD_METERS, share);
}

/** The road of a lake: the curve through its shape, scaled to the lake's distance. */
function buildRoad(lakeId: LakeId): readonly RoadPoint[] {
  const samples = sampleCurve(forLake(ROAD_SHAPES, lakeId));
  const lengths = [0];
  for (let index = 1; index < samples.length; index += 1) {
    const from = samples[index - 1] ?? samples[0];
    const to = samples[index];
    if (from === undefined || to === undefined) continue;
    lengths.push((lengths[index - 1] ?? 0) + Math.hypot(to[0] - from[0], to[1] - from[1]));
  }
  const scale = lakeById(lakeId).distanceMeters / (lengths.at(-1) ?? 1);
  return samples.map(([x, z], index) => {
    const meters = (lengths[index] ?? 0) * scale;
    return { x: x * scale, z: z * scale, meters, width: widthAt(lakeId, meters) };
  });
}

const ROADS: PerLake<readonly RoadPoint[]> = [
  buildRoad(1),
  buildRoad(2),
  buildRoad(3),
  buildRoad(4),
];

/**
 * The center line of the road from the town junction to a lake, junction first. Consecutive
 * points are a few meters apart; the last one is the landing of the lake.
 */
export function roadOf(lakeId: LakeId): readonly RoadPoint[] {
  return forLake(ROADS, lakeId);
}

/** Length of the road to a lake in meters: the lake's `distanceMeters`. */
export function roadLength(lakeId: LakeId): number {
  return roadOf(lakeId).at(-1)?.meters ?? 0;
}

/** The stretch of the road that is the weight limited bridge, if the road has one. */
export function bridgeOf(lakeId: LakeId): RoadSpan | undefined {
  return lakeId === BRIDGE_LAKE ? BRIDGE_SPAN : undefined;
}

/** Index of the last road point at or before `meters`. */
function segmentIndex(road: readonly RoadPoint[], meters: number): number {
  let low = 0;
  let high = road.length - 2;
  while (low < high) {
    const middle = (low + high + 1) >> 1;
    if ((road[middle]?.meters ?? 0) <= meters) low = middle;
    else high = middle - 1;
  }
  return low;
}

/**
 * The point `meters` along the road from the junction toward the lake, facing the lake.
 * Values outside the road are clamped to its ends.
 */
export function pointAlong(lakeId: LakeId, meters: number): Pose {
  const road = roadOf(lakeId);
  const target = clamp(meters, 0, roadLength(lakeId));
  const index = segmentIndex(road, target);
  const from = road[index];
  const to = road[index + 1];
  if (from === undefined || to === undefined) throw new RangeError('A road has two points.');
  const share = (target - from.meters) / Math.max(to.meters - from.meters, 1e-9);
  return {
    x: lerp(from.x, to.x, share),
    z: lerp(from.z, to.z, share),
    heading: headingOf(to.x - from.x, to.z - from.z),
  };
}

/**
 * Length of the drive between two places in meters. Every trip runs through the town
 * junction, as on chain (`roadMeters` in `@deeppull/game-data`).
 */
export function tripLength(from: LocationId, to: LocationId): number {
  if (from === to) return 0;
  return (from === 0 ? 0 : roadLength(from)) + (to === 0 ? 0 : roadLength(to));
}

/**
 * The point `meters` into the drive from one place to another, facing the way of travel: back
 * along the road of `from` to the junction, then out along the road of `to`.
 */
export function tripPoint(from: LocationId, to: LocationId, meters: number): Pose {
  if (from === to) throw new RangeError('A trip goes from one place to another.');
  const target = clamp(meters, 0, tripLength(from, to));
  const firstLeg = from === 0 ? 0 : roadLength(from);
  if (from !== 0 && (target < firstLeg || to === 0)) {
    const pose = pointAlong(from, firstLeg - target);
    return { x: pose.x, z: pose.z, heading: normalizeHeading(pose.heading + Math.PI) };
  }
  // `to` is a lake here: a trip to Town ends on the first leg.
  return to === 0 ? { x: 0, z: 0, heading: 0 } : pointAlong(to, target - firstLeg);
}

// Lakes and areas.

function buildSite(lakeId: LakeId): LakeSite {
  const end = pointAlong(lakeId, roadLength(lakeId));
  const forward = forwardOf(end.heading);
  const half = LAKE_SIZE_METERS / 2;
  const reach = LANDING_TO_SHORE_METERS + half;
  const spot = LANDING_TO_SHORE_METERS - SPOT_FROM_SHORE_METERS;
  return {
    lakeId,
    center: { x: end.x + forward.x * reach, z: end.z + forward.z * reach },
    heading: end.heading,
    size: LAKE_SIZE_METERS,
    cellMeters: LAKE_CELL_METERS,
    waterLevel: WATER_LEVEL,
    landing: end,
    fishingSpot: {
      x: end.x + forward.x * spot,
      z: end.z + forward.z * spot,
      heading: end.heading,
    },
  };
}

const SITES: PerLake<LakeSite> = [buildSite(1), buildSite(2), buildSite(3), buildSite(4)];

/** Where a lake lies and how its grid sits on the water. */
export function lakeSite(lakeId: LakeId): LakeSite {
  return forLake(SITES, lakeId);
}

/** The center of a place: the town junction, or the middle of a lake's water. */
export function placeOf(location: LocationId): Place {
  return location === 0 ? { x: 0, z: 0 } : lakeSite(location).center;
}

/** Radius of the flat area of a place around `placeOf`. */
export function areaRadius(location: LocationId): number {
  return location === 0 ? TOWN_RADIUS_METERS : LAKE_AREA_RADIUS_METERS;
}

const LOCATION_IDS: readonly LocationId[] = [0, ...LAKE_IDS];

/** The place whose area holds a point, or undefined between places. */
export function areaAt(x: number, z: number): LocationId | undefined {
  return LOCATION_IDS.find((location) => {
    const center = placeOf(location);
    return Math.hypot(x - center.x, z - center.z) <= areaRadius(location);
  });
}

/**
 * The world position of the center of a fishing cell. Column 0 is on the left as seen from
 * the near shore, row 0 is the far shore, and the cell index is `row * 12 + column`.
 */
export function lakeCellCenter(lakeId: LakeId, cell: number): Place {
  if (!Number.isInteger(cell) || cell < 0 || cell >= GRID_SIZE * GRID_SIZE) {
    throw new RangeError(`Cell index ${cell} is outside the grid.`);
  }
  const site = lakeSite(lakeId);
  const half = site.size / 2;
  const across = ((cell % GRID_SIZE) + 0.5) * site.cellMeters - half;
  const toward = (Math.floor(cell / GRID_SIZE) + 0.5) * site.cellMeters - half;
  const forward = forwardOf(site.heading);
  const right = rightOf(site.heading);
  return {
    x: site.center.x + right.x * across - forward.x * toward,
    z: site.center.z + right.z * across - forward.z * toward,
  };
}

// Channels.

/**
 * A straight channel of the region along the `across` axis of a frame (`toward` is the frame's
 * heading, `across` to its right): the creek under the weight limited bridge and the City River.
 * Their banks are level with the flat ground at the corridor's edges.
 */
export interface ChannelCorridor {
  readonly id: 'creek' | 'river';
  readonly origin: Place;
  readonly heading: number;
  /** How far the channel runs to each side of the origin along `across`. */
  readonly halfLength: number;
  /** The ground of the channel spans this range of `toward`. */
  readonly toward: readonly [number, number];
}

/**
 * The creek crosses the Village Pond road at the middle of the bridge span, square to the road
 * (the Bridge Creek location, ADR 0008). Its bed is 6 meters wide between banks at height 0
 * (`CREEK_TOWARD_METERS`). It runs 440 meters to each side of the middle of the span, which is
 * 365 meters beyond the location's area.
 */
const CREEK_HALF_LENGTH_METERS = 440;
/**
 * The City River runs straight through its lake area along `across` (the City River location)
 * and on through the region, 640 meters to each side of the lake's center (565 beyond the
 * area); its ground spans the location's cross section, from the plaza on the near side to the
 * top of the far embankment.
 */
const RIVER_LAKE: LakeId = 3;
const RIVER_TOWARD: readonly [number, number] = [-25, 48];
const RIVER_HALF_LENGTH_METERS = 640;

function buildChannels(): readonly ChannelCorridor[] {
  const bridge = bridgeOf(BRIDGE_LAKE);
  const channels: ChannelCorridor[] = [];
  if (bridge !== undefined) {
    const middle = pointAlong(BRIDGE_LAKE, (bridge.start + bridge.end) / 2);
    channels.push({
      id: 'creek',
      origin: { x: middle.x, z: middle.z },
      heading: middle.heading,
      halfLength: CREEK_HALF_LENGTH_METERS,
      toward: CREEK_TOWARD_METERS,
    });
  }
  const river = lakeSite(RIVER_LAKE);
  channels.push({
    id: 'river',
    origin: river.center,
    heading: river.heading,
    halfLength: RIVER_HALF_LENGTH_METERS,
    toward: RIVER_TOWARD,
  });
  return channels;
}

const CHANNELS: readonly ChannelCorridor[] = buildChannels();

/** The channels of the region: the creek under the bridge and the City River. */
export function channelCorridors(): readonly ChannelCorridor[] {
  return CHANNELS;
}

/**
 * The discs where a fishing location draws its own ground (ADR 0008): every lake area, and the
 * Bridge Creek location around the middle of the bridge span, which is no lake. The region
 * terrain leaves a hole of `LAKE_AREA_RADIUS_METERS` there once the location is mounted
 * (`scenes/world/ground-holes.ts`), and each location's ground meets the circle at height 0
 * (but where a channel crosses it). So the region ground is flat over every one of these discs
 * and blends into the hills only past them: a hill standing over the circle would end in a cut
 * edge high above the location's ground, with the sky showing through the gap under it.
 */
export interface GroundDisc {
  readonly x: number;
  readonly z: number;
  readonly radius: number;
}

function buildGroundDiscs(): readonly GroundDisc[] {
  const discs: GroundDisc[] = LAKE_IDS.map((lakeId) => ({
    ...lakeSite(lakeId).center,
    radius: LAKE_AREA_RADIUS_METERS,
  }));
  const bridge = bridgeOf(BRIDGE_LAKE);
  if (bridge !== undefined) {
    const middle = pointAlong(BRIDGE_LAKE, (bridge.start + bridge.end) / 2);
    discs.push({ x: middle.x, z: middle.z, radius: LAKE_AREA_RADIUS_METERS });
  }
  return discs;
}

const GROUND_DISCS: readonly GroundDisc[] = buildGroundDiscs();

/** The discs of the locations' own grounds, where the region ground lies flat. */
export function locationGroundDiscs(): readonly GroundDisc[] {
  return GROUND_DISCS;
}

/** How far a point lies outside a channel's corridor, in meters: 0 inside it. */
export function channelDistance(corridor: ChannelCorridor, x: number, z: number): number {
  const forward = forwardOf(corridor.heading);
  const dx = x - corridor.origin.x;
  const dz = z - corridor.origin.z;
  const across = -dx * forward.z + dz * forward.x;
  const toward = dx * forward.x + dz * forward.z;
  const [low, high] = corridor.toward;
  const outAcross = Math.max(Math.abs(across) - corridor.halfLength, 0);
  const outToward = Math.max(low - toward, 0, toward - high);
  return Math.hypot(outAcross, outToward);
}

/** True when a point lies in a channel or within `margin` meters of one. */
export function nearChannel(x: number, z: number, margin: number): boolean {
  return CHANNELS.some((corridor) => channelDistance(corridor, x, z) <= margin);
}

function buildBounds(): RegionBounds {
  const xs: number[] = [];
  const zs: number[] = [];
  for (const lakeId of LAKE_IDS) {
    for (const point of roadOf(lakeId)) {
      xs.push(point.x);
      zs.push(point.z);
    }
    const center = placeOf(lakeId);
    xs.push(center.x - LAKE_AREA_RADIUS_METERS, center.x + LAKE_AREA_RADIUS_METERS);
    zs.push(center.z - LAKE_AREA_RADIUS_METERS, center.z + LAKE_AREA_RADIUS_METERS);
  }
  return {
    minX: Math.min(...xs) - REGION_MARGIN_METERS,
    maxX: Math.max(...xs) + REGION_MARGIN_METERS,
    minZ: Math.min(...zs) - REGION_MARGIN_METERS,
    maxZ: Math.max(...zs) + REGION_MARGIN_METERS,
  };
}

/** The land that holds every road and area, with a margin of countryside around it. */
export const REGION_BOUNDS: RegionBounds = buildBounds();

// Distance to the roads, through a grid of buckets so that a query checks a few segments.

/** Road edge distances are exact up to this many meters. */
export const ROAD_QUERY_METERS = 50;
const BUCKET_METERS = 64;

interface Segment {
  readonly ax: number;
  readonly az: number;
  readonly bx: number;
  readonly bz: number;
  readonly halfA: number;
  readonly halfB: number;
}

let buckets: Map<string, Segment[]> | undefined;

function bucketKey(column: number, row: number): string {
  return `${column}:${row}`;
}

function roadBuckets(): Map<string, Segment[]> {
  if (buckets !== undefined) return buckets;
  const built = new Map<string, Segment[]>();
  for (const lakeId of LAKE_IDS) {
    const road = roadOf(lakeId);
    for (let index = 0; index < road.length - 1; index += 1) {
      const a = road[index];
      const b = road[index + 1];
      if (a === undefined || b === undefined) continue;
      const segment = {
        ax: a.x,
        az: a.z,
        bx: b.x,
        bz: b.z,
        halfA: a.width / 2,
        halfB: b.width / 2,
      };
      const reach = ROAD_QUERY_METERS + Math.max(segment.halfA, segment.halfB);
      const minColumn = Math.floor((Math.min(a.x, b.x) - reach) / BUCKET_METERS);
      const maxColumn = Math.floor((Math.max(a.x, b.x) + reach) / BUCKET_METERS);
      const minRow = Math.floor((Math.min(a.z, b.z) - reach) / BUCKET_METERS);
      const maxRow = Math.floor((Math.max(a.z, b.z) + reach) / BUCKET_METERS);
      for (let column = minColumn; column <= maxColumn; column += 1) {
        for (let row = minRow; row <= maxRow; row += 1) {
          const key = bucketKey(column, row);
          const list = built.get(key);
          if (list === undefined) built.set(key, [segment]);
          else list.push(segment);
        }
      }
    }
  }
  buckets = built;
  return built;
}

/**
 * How far a point is from the edge of the nearest road surface, in meters: 0 or less on a
 * road. Exact up to `ROAD_QUERY_METERS`; farther points give `Infinity`.
 */
export function roadEdgeDistance(x: number, z: number): number {
  return nearestRoad(x, z).edge;
}

/** The nearest road to a point: `roadEdgeDistance`, and the road's width there (0 if none). */
export interface NearestRoad {
  readonly edge: number;
  readonly width: number;
}

// One answer object, overwritten by each query: the physics step asks every step.
const NEAREST: { edge: number; width: number } = { edge: Infinity, width: 0 };

/**
 * The edge distance of the nearest road surface and its width there. The result is reused by
 * the next call: read it at once, never keep it.
 */
export function nearestRoad(x: number, z: number): NearestRoad {
  NEAREST.edge = Infinity;
  NEAREST.width = 0;
  const segments = roadBuckets().get(
    bucketKey(Math.floor(x / BUCKET_METERS), Math.floor(z / BUCKET_METERS)),
  );
  if (segments === undefined) return NEAREST;
  let best = Infinity;
  let width = 0;
  for (const segment of segments) {
    const dx = segment.bx - segment.ax;
    const dz = segment.bz - segment.az;
    const lengthSquared = dx * dx + dz * dz;
    const share =
      lengthSquared === 0
        ? 0
        : clamp(((x - segment.ax) * dx + (z - segment.az) * dz) / lengthSquared, 0, 1);
    const distance = Math.hypot(x - (segment.ax + dx * share), z - (segment.az + dz * share));
    const half = lerp(segment.halfA, segment.halfB, share);
    const edge = distance - half;
    if (edge < best) {
      best = edge;
      width = half * 2;
    }
  }
  if (best <= ROAD_QUERY_METERS) {
    NEAREST.edge = best;
    NEAREST.width = width;
  }
  return NEAREST;
}

// The graded roadside of the settlements.

interface GradedStretch {
  readonly minX: number;
  readonly maxX: number;
  readonly minZ: number;
  readonly maxZ: number;
  readonly segments: readonly Segment[];
}

let graded: readonly GradedStretch[] | undefined;

/** The road segments of each settlement's stretch, with a box around their graded ground. */
function gradedStretches(): readonly GradedStretch[] {
  if (graded !== undefined) return graded;
  const reach = GRADED_DEPTH_METERS + GRADED_BLEND_METERS + WIDE_ROAD_METERS;
  graded = SETTLEMENTS.map((settlement) => {
    const road = roadOf(settlement.lakeId);
    const segments: Segment[] = [];
    for (let index = 0; index < road.length - 1; index += 1) {
      const a = road[index];
      const b = road[index + 1];
      if (a === undefined || b === undefined) continue;
      if (b.meters < settlement.from || a.meters > settlement.to) continue;
      segments.push({ ax: a.x, az: a.z, bx: b.x, bz: b.z, halfA: a.width / 2, halfB: b.width / 2 });
    }
    const xs = segments.flatMap((segment) => [segment.ax, segment.bx]);
    const zs = segments.flatMap((segment) => [segment.az, segment.bz]);
    return {
      minX: Math.min(...xs) - reach,
      maxX: Math.max(...xs) + reach,
      minZ: Math.min(...zs) - reach,
      maxZ: Math.max(...zs) + reach,
      segments,
    };
  });
  return graded;
}

/**
 * 1 on the graded roadside of a settlement (`systems/placement/settlements.ts`), where the
 * lots stand level, falling to 0 over the blend beyond it; 0 elsewhere.
 */
function gradedFlatness(x: number, z: number): number {
  let flat = 0;
  for (const stretch of gradedStretches()) {
    if (x < stretch.minX || x > stretch.maxX || z < stretch.minZ || z > stretch.maxZ) continue;
    let best = Infinity;
    for (const segment of stretch.segments) {
      const dx = segment.bx - segment.ax;
      const dz = segment.bz - segment.az;
      const lengthSquared = dx * dx + dz * dz;
      const share =
        lengthSquared === 0
          ? 0
          : clamp(((x - segment.ax) * dx + (z - segment.az) * dz) / lengthSquared, 0, 1);
      const distance = Math.hypot(x - (segment.ax + dx * share), z - (segment.az + dz * share));
      best = Math.min(best, distance - lerp(segment.halfA, segment.halfB, share));
    }
    flat = Math.max(
      flat,
      1 - smoothstep(GRADED_DEPTH_METERS, GRADED_DEPTH_METERS + GRADED_BLEND_METERS, best),
    );
    if (flat >= 1) return 1;
  }
  return flat;
}

// Terrain.

/** Height of the highest hills above the flat ground of the roads and areas. */
const HILL_METERS = 22;
/** Flat ground on each side of a road surface before the land may rise. */
const ROAD_SHOULDER_METERS = 2;
const ROAD_BLEND_METERS = 40;
const AREA_BLEND_METERS = 50;
/** The bank between the flat lake area and the water. */
const BANK_METERS = 3;
/** Depth of the lakebed in the middle of the water, below the surface. */
const LAKE_DEPTH_METERS = 3.5;
/** Flat ground on each side of a channel before the land may rise, and the blend after it. */
const CHANNEL_SHOULDER_METERS = 4;
const CHANNEL_BLEND_METERS = 40;
const NOISE_SEED = 0x5eed;
const NOISE_OCTAVES: readonly (readonly [wavelength: number, weight: number])[] = [
  [380, 0.55],
  [160, 0.3],
  [64, 0.15],
];

/** A hash of a lattice point to a value in [0, 1). */
function lattice(column: number, row: number, seed: number): number {
  let hash =
    Math.imul(column, 0x27d4eb2d) ^ Math.imul(row, 0x165667b1) ^ Math.imul(seed, 0x9e3779b1);
  hash = Math.imul(hash ^ (hash >>> 15), 0x85ebca6b);
  hash = Math.imul(hash ^ (hash >>> 13), 0xc2b2ae35);
  hash ^= hash >>> 16;
  return (hash >>> 0) / 4_294_967_296;
}

function fade(t: number): number {
  return t * t * t * (t * (t * 6 - 15) + 10);
}

/** Smooth value noise in [0, 1) with one lattice point per unit. */
function valueNoise(x: number, z: number, seed: number): number {
  const column = Math.floor(x);
  const row = Math.floor(z);
  const u = fade(x - column);
  const v = fade(z - row);
  const top = lerp(lattice(column, row, seed), lattice(column + 1, row, seed), u);
  const bottom = lerp(lattice(column, row + 1, seed), lattice(column + 1, row + 1, seed), u);
  return lerp(top, bottom, v);
}

/** Rolling hills before the roads and areas flatten them. */
function hills(x: number, z: number): number {
  let sum = 0;
  for (const [index, [wavelength, weight]] of NOISE_OCTAVES.entries()) {
    sum += weight * valueNoise(x / wavelength, z / wavelength, NOISE_SEED + index);
  }
  return HILL_METERS * smoothstep(0.3, 0.85, sum);
}

/**
 * 1 where the ground must be flat (roads, the roadside of settlements, Town, lake areas,
 * channels), falling to 0 in open land.
 */
function flatness(x: number, z: number): number {
  let flat =
    1 -
    smoothstep(
      ROAD_SHOULDER_METERS,
      ROAD_SHOULDER_METERS + ROAD_BLEND_METERS,
      roadEdgeDistance(x, z),
    );
  if (flat < 1) flat = Math.max(flat, gradedFlatness(x, z));
  for (const corridor of CHANNELS) {
    if (flat >= 1) return 1;
    const distance = channelDistance(corridor, x, z);
    flat = Math.max(
      flat,
      1 -
        smoothstep(
          CHANNEL_SHOULDER_METERS,
          CHANNEL_SHOULDER_METERS + CHANNEL_BLEND_METERS,
          distance,
        ),
    );
  }
  // Town, and every disc where a location draws its own ground (the lake areas, Bridge Creek).
  const town = placeOf(0);
  const townRadius = areaRadius(0);
  const fromTown = Math.hypot(x - town.x, z - town.z);
  flat = Math.max(flat, 1 - smoothstep(townRadius, townRadius + AREA_BLEND_METERS, fromTown));
  for (const disc of GROUND_DISCS) {
    if (flat >= 1) return 1;
    const distance = Math.hypot(x - disc.x, z - disc.z);
    flat = Math.max(flat, 1 - smoothstep(disc.radius, disc.radius + AREA_BLEND_METERS, distance));
  }
  return flat;
}

/** The ground at a lake: the bank down to the water, and the lakebed under it. */
function lakeGround(x: number, z: number, height: number): number {
  const half = LAKE_SIZE_METERS / 2;
  for (const site of SITES) {
    const dx = x - site.center.x;
    const dz = z - site.center.z;
    if (Math.abs(dx) > half * 1.5 + BANK_METERS || Math.abs(dz) > half * 1.5 + BANK_METERS) {
      continue;
    }
    const forward = forwardOf(site.heading);
    const across = Math.abs(dx * forward.z - dz * forward.x);
    const along = Math.abs(dx * forward.x + dz * forward.z);
    const outside = Math.hypot(Math.max(across - half, 0), Math.max(along - half, 0));
    if (outside >= BANK_METERS) continue;
    if (outside > 0) return WATER_LEVEL * (1 - smoothstep(0, BANK_METERS, outside));
    const inside = Math.min(half - across, half - along);
    return WATER_LEVEL - LAKE_DEPTH_METERS * smoothstep(0, half * 0.8, inside);
  }
  return height;
}

/**
 * Height of the ground at a point. Roads, Town, the lake areas, and the channels are flat at
 * height 0; the land between them rolls into hills of up to 22 meters. The bank and the bed of
 * each lake go below 0 (the water surface is `WATER_LEVEL`). The creek under the Village Pond
 * bridge and the City River beyond its area are channels narrower than the terrain's cells:
 * their ground is a mesh of its own (`channelCorridors`), and the terrain under them stays at 0.
 */
export function terrainHeight(x: number, z: number): number {
  const flat = flatness(x, z);
  const height = flat >= 1 ? 0 : hills(x, z) * (1 - flat);
  return lakeGround(x, z, height);
}
