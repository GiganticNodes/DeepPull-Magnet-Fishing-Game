import { LAKE_IDS, type LakeId } from '@deeppull/game-data';

import { bridgeOf, roadOf } from '../world-layout.ts';
import { apronCut, apronSurfaceHeight } from './road-apron.ts';
import {
  ROAD_EDGES,
  ROAD_LIFT,
  cutSection,
  inRoadGap,
  profileOf,
  roadSections,
  segmentPieces,
  surfaceOf,
  type RoadGap,
  type SectionEdge,
} from './road-mesh.ts';

/**
 * The surface the road ribbons draw (`road-mesh.ts`), for whatever rests on it: the height of
 * the ribbon under a point, and the same ribbon as a triangle mesh for the physics world, so
 * that the wheels of a vehicle roll on the asphalt that is drawn instead of the flat ground a few
 * centimeters below it. Pure.
 */

/** The stretches the ribbon leaves to the Bridge Creek location while it is in the scene. */
export function creekGaps(): readonly RoadGap[] {
  return LAKE_IDS.flatMap((lakeId) => {
    const span = bridgeOf(lakeId);
    return span === undefined ? [] : [{ lakeId, start: span.start, end: span.end }];
  });
}

/** A collider of the road ribbons: shared vertices and their triangles. */
export interface RoadCollider {
  readonly vertices: Float32Array;
  readonly indices: Uint32Array;
}

/**
 * The ribbons of every road as one indexed triangle mesh, the same surface `buildRoadMesh`
 * draws, without the stretches of `gaps`. Neighboring strips share their edges, so nothing
 * catches on a seam.
 */
export function buildRoadCollider(
  lakeIds: readonly LakeId[] = LAKE_IDS,
  gaps: readonly RoadGap[] = [],
): RoadCollider {
  const vertices: number[] = [];
  const indices: number[] = [];
  for (const lakeId of lakeIds) {
    const road = roadOf(lakeId);
    const sections = roadSections(lakeId);
    const base = vertices.length / 3;
    for (const section of sections) {
      for (const edge of section) vertices.push(edge.x, edge.y, edge.z);
    }
    // A section cut where a gap begins or ends gets vertices of its own.
    const cut = (section: readonly SectionEdge[]): number => {
      const first = vertices.length / 3;
      for (const edge of section) vertices.push(edge.x, edge.y, edge.z);
      return first;
    };
    for (let index = 0; index < road.length - 1; index += 1) {
      const point = road[index];
      const after = road[index + 1];
      if (point === undefined || after === undefined) continue;
      for (const piece of segmentPieces(gaps, lakeId, point.meters, after.meters)) {
        const here =
          piece.keeps === 'next'
            ? cut(cutSection(lakeId, point, after, piece.from, after))
            : base + index * ROAD_EDGES;
        const next =
          piece.keeps === 'here'
            ? cut(cutSection(lakeId, point, after, piece.to, point))
            : base + (index + 1) * ROAD_EDGES;
        for (let edge = 0; edge < ROAD_EDGES - 1; edge += 1) {
          // Counter clockwise seen from above, as the drawn ribbon.
          indices.push(here + edge, here + edge + 1, next + edge);
          indices.push(here + edge + 1, next + edge + 1, next + edge);
        }
      }
    }
  }
  return { vertices: new Float32Array(vertices), indices: new Uint32Array(indices) };
}

// Height queries go through a grid of buckets, so that a query checks a few segments.

interface Segment {
  readonly lakeId: LakeId;
  readonly ax: number;
  readonly az: number;
  readonly bx: number;
  readonly bz: number;
  readonly startMeters: number;
  readonly endMeters: number;
  readonly widthA: number;
  readonly widthB: number;
  /** The first and the last segment of a road: the ribbon ends square there. */
  readonly first: boolean;
  readonly last: boolean;
}

const BUCKET_METERS = 32;
/** The widest cross section reaches this far past the edge of the road (the gravel shoulder). */
const SHOULDER_REACH_METERS = 1;

let buckets: Map<string, Segment[]> | undefined;

function bucketKey(column: number, row: number): string {
  return `${column}:${row}`;
}

function segmentBuckets(): Map<string, Segment[]> {
  if (buckets !== undefined) return buckets;
  const built = new Map<string, Segment[]>();
  for (const lakeId of LAKE_IDS) {
    const road = roadOf(lakeId);
    for (let index = 0; index < road.length - 1; index += 1) {
      const a = road[index];
      const b = road[index + 1];
      if (a === undefined || b === undefined) continue;
      const segment: Segment = {
        lakeId,
        ax: a.x,
        az: a.z,
        bx: b.x,
        bz: b.z,
        startMeters: a.meters,
        endMeters: b.meters,
        widthA: a.width,
        widthB: b.width,
        first: index === 0,
        last: index === road.length - 2,
      };
      const reach = Math.max(a.width, b.width) / 2 + SHOULDER_REACH_METERS;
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

/** The outer edge of a cross section still counts this far past it (rounding, bends). */
const EDGE_TOLERANCE_METERS = 0.02;

/** Height of a cross section `offset` meters across from its center line (either side). */
function profileHeight(offsets: readonly number[], heights: readonly number[], offset: number) {
  const outer = offsets.at(-1) ?? 0;
  if (offset > outer && offset <= outer + EDGE_TOLERANCE_METERS) return heights.at(-1);
  for (let edge = 0; edge < offsets.length - 1; edge += 1) {
    const from = offsets[edge] ?? 0;
    const to = offsets[edge + 1] ?? 0;
    if (offset < from || offset > to) continue;
    const share = to === from ? 0 : (offset - from) / (to - from);
    const low = heights[edge] ?? 0;
    return low + ((heights[edge + 1] ?? 0) - low) * share;
  }
  return undefined;
}

/**
 * Height of the road ribbon at a point, or `-Infinity` off every road (and inside `gaps`). Where
 * roads overlap, as at the town junction, the highest ribbon counts, as it is the one drawn.
 */
export function roadSurfaceHeight(x: number, z: number, gaps: readonly RoadGap[] = []): number {
  // The aprons at the location joints take the ribbon's place over their stretch.
  const cut = apronCut(gaps);
  const apron = apronSurfaceHeight(x, z, cut.aprons);
  const segments = segmentBuckets().get(
    bucketKey(Math.floor(x / BUCKET_METERS), Math.floor(z / BUCKET_METERS)),
  );
  if (segments === undefined) return apron;
  let best = apron;
  for (const segment of segments) {
    const dx = segment.bx - segment.ax;
    const dz = segment.bz - segment.az;
    const lengthSquared = dx * dx + dz * dz;
    if (lengthSquared === 0) continue;
    const along = ((x - segment.ax) * dx + (z - segment.az) * dz) / lengthSquared;
    // Past the square ends of a road there is no ribbon; past a joint between two segments the
    // nearest point is the joint, which covers the outside of a bend as the ribbon does.
    if ((along < 0 && segment.first) || (along > 1 && segment.last)) continue;
    const share = Math.min(1, Math.max(0, along));
    if (inRoadGap(cut.gaps, segment.lakeId, segment.startMeters, segment.endMeters)) continue;
    // Within a segment a gap cuts, only its parts outside the gap are drawn, each in the
    // surface and width of the point it keeps (`segmentPieces`).
    const piece = segmentPieces(
      cut.gaps,
      segment.lakeId,
      segment.startMeters,
      segment.endMeters,
    ).find((part) => share >= part.from && share <= part.to);
    if (piece === undefined) continue;
    // Distance from the center line; every cross section is the same on both sides.
    const offset = Math.hypot(x - (segment.ax + dx * share), z - (segment.az + dz * share));
    const meters = segment.startMeters + (segment.endMeters - segment.startMeters) * share;
    const kept =
      piece.keeps === 'both'
        ? undefined
        : piece.keeps === 'here'
          ? { meters: segment.startMeters, width: segment.widthA }
          : { meters: segment.endMeters, width: segment.widthB };
    const width = kept?.width ?? segment.widthA + (segment.widthB - segment.widthA) * share;
    const point = { x, z, meters: kept?.meters ?? meters, width };
    const profile = profileOf(surfaceOf(segment.lakeId, point), width);
    const height = profileHeight(profile.offsets, profile.heights, offset);
    if (height !== undefined) best = Math.max(best, ROAD_LIFT + height);
  }
  return best;
}
