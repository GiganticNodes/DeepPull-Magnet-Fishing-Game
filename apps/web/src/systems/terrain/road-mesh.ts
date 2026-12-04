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

/** Paint dashes are this long, with gaps as long. */
const DASH_METERS = 6;
/** No center marks this close to the junction, where the roads overlap. */
const MARK_FROM_METERS = 24;

/** The surface at a point of a road. */
export function surfaceOf(lakeId: LakeId, point: RoadPoint): RoadSurface {
  const bridge = bridgeOf(lakeId);
  if (bridge !== undefined && point.meters >= bridge.start && point.meters <= bridge.end) {
    return 'deck';
  }
  return point.width > (WIDE_ROAD_METERS + NARROW_ROAD_METERS) / 2 ? 'asphalt' : 'track';
}

/** The cross section of a road surface of this width. */
export function profileOf(surface: RoadSurface, width: number): Profile {
  const half = width / 2;
  switch (surface) {
    case 'asphalt':
      return {
        offsets: [-(half + 1), -half, -(half - 0.2), -0.08, 0.08, half - 0.2, half, half + 1],
        heights: [-0.025, 0, 0.012, 0.06, 0.06, 0.012, 0, -0.025],
        strips: ['gravel', 'line', 'asphalt', 'mark', 'asphalt', 'line', 'gravel'],
      };
    case 'track':
      return {
        offsets: [-(half + 0.8), -half, -0.95, -0.35, 0.35, 0.95, half, half + 0.8],
        heights: [-0.025, 0, 0.02, 0.035, 0.035, 0.02, 0, -0.025],
        strips: ['verge', 'dirt', 'rut', 'grassStrip', 'rut', 'dirt', 'verge'],
      };
    case 'deck':
      return {
        offsets: [-(half + 0.3), -half, -(half - 0.25), -0.08, 0.08, half - 0.25, half, half + 0.3],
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

/** The color of a strip on the segment that starts `meters` along its road. */
function stripColor(
  strip: Profile['strips'][number],
  surface: RoadSurface,
  meters: number,
  segment: number,
): Rgb {
  if (strip === 'mark') {
    const dash = meters >= MARK_FROM_METERS && Math.floor(meters / DASH_METERS) % 2 === 0;
    return surface === 'asphalt' && dash ? LINEAR.line : LINEAR.asphalt;
  }
  if (strip === 'plank' && segment % 2 === 1) return LINEAR.plankEdge;
  return LINEAR[strip];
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

/** Builds the ribbons of every road, without the stretches of `gaps`. */
export function buildRoadMesh(
  lakeIds: readonly LakeId[] = LAKE_IDS,
  gaps: readonly RoadGap[] = [],
): RoadMesh {
  const positions: number[] = [];
  const normals: number[] = [];
  const colors: number[] = [];

  const vertex = (x: number, y: number, z: number, color: Rgb) => {
    positions.push(x, y, z);
    colors.push(color[0], color[1], color[2]);
  };

  for (const lakeId of lakeIds) {
    const road = roadOf(lakeId);
    const sections = roadSections(lakeId);
    for (let index = 0; index < road.length - 1; index += 1) {
      const point = road[index];
      const here = sections[index];
      const next = sections[index + 1];
      if (point === undefined || here === undefined || next === undefined) continue;
      const after = road[index + 1];
      if (after !== undefined && inRoadGap(gaps, lakeId, point.meters, after.meters)) continue;
      const surface = surfaceOf(lakeId, point);
      const profile = profileOf(surface, point.width);
      for (let edge = 0; edge < ROAD_EDGES - 1; edge += 1) {
        const a = here[edge];
        const a1 = here[edge + 1];
        const b = next[edge];
        const b1 = next[edge + 1];
        const strip = profile.strips[edge];
        if (a === undefined || a1 === undefined || b === undefined || b1 === undefined) continue;
        if (strip === undefined) continue;
        const color = stripColor(strip, surface, point.meters, index);
        // Counter clockwise seen from above: (a, a1, b) and (a1, b1, b).
        vertex(a.x, a.y, a.z, color);
        vertex(a1.x, a1.y, a1.z, color);
        vertex(b.x, b.y, b.z, color);
        vertex(a1.x, a1.y, a1.z, color);
        vertex(b1.x, b1.y, b1.z, color);
        vertex(b.x, b.y, b.z, color);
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
  };
}
