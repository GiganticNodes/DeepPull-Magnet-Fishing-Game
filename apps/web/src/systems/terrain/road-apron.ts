import { BRIDGE_ROAD_METERS, LAKE_IDS, type LakeId } from '@deeppull/game-data';

import { bridgeOf, forwardOf, pointAlong, roadLength, roadOf } from '../world-layout.ts';
import { linearOf, type Rgb } from './colors.ts';
import { ROAD_COLORS } from './palette.ts';
import {
  ROAD_LIFT,
  profileOf,
  surfaceOf,
  ROAD_DETAIL_CODES,
  type Profile,
  type RoadGap,
  type RoadMesh,
} from './road-mesh.ts';

/**
 * The aprons where a location's own surface takes over from the world road (presentation and
 * the surface wheels and feet stand on; off chain). A road does not stop in a straight line: over
 * the last few meters before each joint the ribbon narrows to the width of the location's road,
 * eases down to the height of the location's ground so nothing steps, and its asphalt breaks up,
 * the edges first, into gravel and then the location's dirt (or gravel), paint fading before
 * it. At Bridge Creek the 7 m asphalt meets the creek's 4.6 m dirt road at both ends of the
 * span (while the location is in the scene, as the ribbon then leaves the span to it); at a
 * lake the road ends at the landing, in the location's ground.
 *
 * The ribbon (`road-mesh.ts`) leaves an apron's stretch out (`withAprons` adds them to its gaps),
 * and the apron starts on the ribbon's own cut section: same edges, same heights, same colors.
 * Pure: plain arrays, deterministic.
 */

/** Rows of an apron are this far apart along the road, in meters. */
const ROW_METERS = 0.5;
/** A strip of the cross section is cut into pieces about this wide, in meters. */
const COLUMN_METERS = 0.45;
/**
 * The apron's end lies this far above the location's ground, in meters: enough for the depth
 * bias to keep it in front (no z-fighting), too little for a wheel or a foot to feel.
 */
const END_CLEARANCE = 0.012;
/**
 * Height of the Bridge Creek location's ground at both ends of its span, above the flat ground:
 * its embankments come down to the meadow there (`span.profile` ends within a centimeter of it,
 * `road-apron.test.ts` checks the shipped layout).
 */
const CREEK_JOINT_HEIGHT = 0;
/** Height of a lake location's ground at the landing: its road corridor is graded flat. */
const LANDING_HEIGHT = 0;
/** At the joint the gravel shoulders have narrowed to this share of their width. */
const END_SHOULDER_SHARE = 0.4;

/**
 * What the asphalt gives way to at a location: it breaks up into dirt or gravel, or (in a paved
 * place) stays asphalt to a clean edge on the paving, only its paint wearing off.
 */
export type ApronEnd = 'dirt' | 'gravel' | 'asphalt';

export interface Apron {
  readonly lakeId: LakeId;
  /** Road meters where the location's own surface begins. */
  readonly joint: number;
  /** +1 when the location lies past the joint (toward the lake), -1 when before it. */
  readonly side: 1 | -1;
  /** Length of the apron along the road, in meters, ending at the joint. */
  readonly length: number;
  /** Width of the location's road at the joint, in meters (its surface, without verges). */
  readonly endWidth: number;
  /** Height of the location's ground at the joint above the flat ground under the road. */
  readonly endHeight: number;
  readonly end: ApronEnd;
}

/** Where the apron of the Bridge Creek span begins on each side, and how long it is. */
export const CREEK_APRON_METERS = 10;
/** The road ends at a lake landing over this many meters. */
export const LANDING_APRON_METERS = 8;

/**
 * What each lake's location has at the landing, where its road ends: the surface the road breaks
 * into and the width of that way into the location. Village Pond: a dirt turnout in the grass,
 * the color of the jetty path beyond it; Forest Lake: the narrow track runs into the dirt
 * clearing; City River: the asphalt meets the plaza's paving at a clean edge; Quarry Lake: the
 * gravel apron by the crane pad.
 */
const LANDINGS: Readonly<Record<LakeId, { readonly end: ApronEnd; readonly width: number }>> = {
  1: { end: 'dirt', width: 6 },
  2: { end: 'dirt', width: 3.6 },
  3: { end: 'asphalt', width: 7 },
  4: { end: 'gravel', width: 7 },
};

/**
 * Every apron of the world with the ribbon's `gaps`: the Bridge Creek joints only while a gap
 * leaves the bridge span to the location (it is in the scene), else the ribbon crosses the
 * placeholder bridge and has no joint there; the landings always.
 */
export function roadAprons(gaps: readonly RoadGap[]): readonly Apron[] {
  const aprons: Apron[] = [];
  for (const lakeId of LAKE_IDS) {
    const span = bridgeOf(lakeId);
    const creek =
      span !== undefined &&
      gaps.some((gap) => gap.lakeId === lakeId && gap.start <= span.start && gap.end >= span.end);
    if (span !== undefined && creek) {
      const common = {
        lakeId,
        length: CREEK_APRON_METERS,
        endWidth: BRIDGE_ROAD_METERS,
        endHeight: CREEK_JOINT_HEIGHT,
        end: 'dirt' as const,
      };
      aprons.push({ ...common, joint: span.start, side: 1 });
      aprons.push({ ...common, joint: span.end, side: -1 });
    }
    const landing = LANDINGS[lakeId];
    aprons.push({
      lakeId,
      joint: roadLength(lakeId),
      side: 1,
      length: LANDING_APRON_METERS,
      endWidth: landing.width,
      endHeight: LANDING_HEIGHT,
      end: landing.end,
    });
  }
  return aprons;
}

/** The stretch of road an apron covers, as a gap of the ribbon. */
export function apronGap(apron: Apron): RoadGap {
  const start = apron.joint - apron.side * apron.length;
  return {
    lakeId: apron.lakeId,
    start: Math.min(start, apron.joint),
    end: Math.max(start, apron.joint),
  };
}

/** `gaps` and the stretches of every apron: what the ribbon leaves out. */
export function withAprons(gaps: readonly RoadGap[], aprons: readonly Apron[]): RoadGap[] {
  return [...gaps, ...aprons.map(apronGap)];
}

/** The aprons of some gaps and the gaps the ribbon then has, kept per set of gaps. */
export interface ApronCut {
  readonly aprons: readonly Apron[];
  readonly gaps: readonly RoadGap[];
}

const cuts = new Map<string, ApronCut>();
let noGaps: ApronCut | undefined;

/**
 * The aprons that go with the ribbon's `gaps` and the ribbon's gaps with them, cached: height
 * queries ask for it every frame, so a set of gaps seen before only costs a short key (and no
 * gaps, while Bridge Creek is away, nothing at all).
 */
export function apronCut(gaps: readonly RoadGap[]): ApronCut {
  if (gaps.length === 0) {
    if (noGaps === undefined) {
      const aprons = roadAprons(gaps);
      noGaps = { aprons, gaps: withAprons(gaps, aprons) };
    }
    return noGaps;
  }
  let key = '';
  for (const gap of gaps) key += `${gap.lakeId}:${gap.start}:${gap.end};`;
  const cached = cuts.get(key);
  if (cached !== undefined) return cached;
  const aprons = roadAprons(gaps);
  const cut = { aprons, gaps: withAprons(gaps, aprons) };
  cuts.set(key, cut);
  return cut;
}

function clamp01(value: number): number {
  return Math.min(1, Math.max(0, value));
}

function smoothstep(from: number, to: number, value: number): number {
  const t = clamp01((value - from) / (to - from));
  return t * t * (3 - 2 * t);
}

function mix(a: Rgb, b: Rgb, t: number): Rgb {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
}

/** A deterministic value in [0, 1) for a grid vertex of an apron. */
function hash(seed: number, row: number, column: number): number {
  let h = Math.imul(seed + 0x9e3779b1, 0x85ebca6b) ^ Math.imul(row + 0x632be5ab, 0xc2b2ae35);
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d) ^ Math.imul(column + 0x27d4eb2f, 0x165667b1);
  h = Math.imul(h ^ (h >>> 13), 0x297a2d39);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

const LINEAR = {
  asphalt: linearOf(ROAD_COLORS.asphalt),
  line: linearOf(ROAD_COLORS.line),
  gravel: linearOf(ROAD_COLORS.gravel),
  dirt: linearOf(ROAD_COLORS.dirt),
  verge: linearOf(ROAD_COLORS.verge),
} as const;

/** One vertex of an apron's grid: where it is, and what its color is made of. */
export interface ApronVertex {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  /** Road meters of its cross section. */
  readonly meters: number;
  /** 0 where the apron leaves the ribbon, 1 at the joint. */
  readonly share: number;
  /** Distance from the center line over the half width of its cross section, 0 to 1. */
  readonly edge: number;
  /** Offset from the center line in meters, to the right as seen facing up the road. */
  readonly offset: number;
  /** A deterministic value in [0, 1): the ragged line of the breakup. */
  readonly noise: number;
}

/**
 * An apron as a grid: `rows` cross sections in road meters order (the winding of the ribbon),
 * each with `columns` vertices from the left edge to the right as seen facing up the road.
 * `strip` names the strip of the cross section (the ribbon's profile) each quad column belongs
 * to, and `strips` the strips by name: a quad takes its strip's colors, as on the ribbon.
 */
export interface ApronGrid {
  readonly apron: Apron;
  readonly rows: number;
  readonly columns: number;
  /** rows x columns vertices, row by row. */
  readonly vertices: readonly ApronVertex[];
  /** For each quad column (columns - 1): the index of its cross section strip. */
  readonly strip: readonly number[];
  readonly strips: Profile['strips'];
}

/**
 * Width of the ribbon where the apron leaves it: the width of the road point its cut piece keeps
 * (`segmentPieces`): the point before the cut when the apron lies past it, the point after the
 * cut when the apron lies before it.
 */
function ribbonWidthAt(lakeId: LakeId, meters: number, side: 1 | -1): number {
  const road = roadOf(lakeId);
  if (side === 1) {
    let width = road[0]?.width ?? 0;
    for (const point of road) {
      if (point.meters > meters) break;
      width = point.width;
    }
    return width;
  }
  return road.find((point) => point.meters >= meters)?.width ?? road.at(-1)?.width ?? 0;
}

/** Builds the grid of an apron. */
export function apronGrid(apron: Apron): ApronGrid {
  const start = apron.joint - apron.side * apron.length;
  const startWidth = ribbonWidthAt(apron.lakeId, start, apron.side);
  const surface = surfaceOf(apron.lakeId, { x: 0, z: 0, meters: start, width: startWidth });
  const base = profileOf(surface, startWidth);
  const stripCount = base.strips.length;
  // Pieces per strip, fixed for the whole apron so the grid is regular.
  const pieces = base.strips.map((_, strip) => {
    const width = (base.offsets[strip + 1] ?? 0) - (base.offsets[strip] ?? 0);
    return Math.max(1, Math.round(width / COLUMN_METERS));
  });
  const columns = 1 + pieces.reduce((sum, count) => sum + count, 0);
  const stripOfQuad: number[] = [];
  pieces.forEach((count, strip) => {
    for (let k = 0; k < count; k += 1) stripOfQuad.push(strip);
  });
  const rows = Math.max(2, Math.round(apron.length / ROW_METERS) + 1);
  const endHeight = apron.endHeight + END_CLEARANCE - ROAD_LIFT;
  const seed = apron.lakeId * 7919 + Math.round(apron.joint * 10);
  const vertices: ApronVertex[] = [];
  const first = Math.min(start, apron.joint);
  for (let row = 0; row < rows; row += 1) {
    // Rows run in road meters (so the winding is the ribbon's); `share` grows toward the joint.
    const meters = first + (apron.length * row) / (rows - 1);
    const share = Math.abs(meters - start) / apron.length;
    const ease = smoothstep(0, 1, share);
    const width = startWidth + (apron.endWidth - startWidth) * ease;
    const profile = profileOf(surface, width);
    // The gravel shoulders narrow toward the joint; the strips inside follow the width.
    const shoulder = 1 - (1 - END_SHOULDER_SHARE) * ease;
    const offsets = profile.offsets.map((offset, edge) => {
      if (edge !== 0 && edge !== profile.offsets.length - 1) return offset;
      const inner = profile.offsets[edge === 0 ? 1 : edge - 1] ?? 0;
      return inner + (offset - inner) * shoulder;
    });
    const pose = pointAlong(apron.lakeId, meters);
    const forward = forwardOf(pose.heading);
    const rightX = -forward.z;
    const rightZ = forward.x;
    const outer = Math.max(Math.abs(offsets[0] ?? 1), Math.abs(offsets.at(-1) ?? 1));
    let column = 0;
    for (let strip = 0; strip < stripCount; strip += 1) {
      const from = offsets[strip] ?? 0;
      const to = offsets[strip + 1] ?? 0;
      const low = profile.heights[strip] ?? 0;
      const high = profile.heights[strip + 1] ?? 0;
      const count = pieces[strip] ?? 1;
      // The last strip also writes its right edge.
      const last = strip === stripCount - 1 ? count : count - 1;
      for (let k = 0; k <= last; k += 1) {
        const t = k / count;
        const offset = from + (to - from) * t;
        const lift = low + (high - low) * t;
        const height = lift + (endHeight - lift) * ease;
        vertices.push({
          x: pose.x + rightX * offset,
          y: ROAD_LIFT + height,
          z: pose.z + rightZ * offset,
          meters,
          share,
          edge: Math.abs(offset) / outer,
          offset,
          noise: hash(seed, row, column),
        });
        column += 1;
      }
    }
  }
  return { apron, rows, columns, vertices, strip: stripOfQuad, strips: base.strips };
}

/**
 * The color of a vertex of an apron: its strip's color on the ribbon side, paint fading first,
 * the asphalt crumbling into gravel and then the location's surface toward the joint, the outer
 * edges ahead of the middle, in a ragged line (`noise`).
 */
export function apronColor(
  strip: Profile['strips'][number] | undefined,
  end: ApronEnd,
  vertex: ApronVertex,
): Rgb {
  const { meters, share, edge, noise } = vertex;
  const endColor = LINEAR[end];
  const paint = strip === 'line' || strip === 'mark';
  const own: Rgb =
    strip === 'mark' || strip === 'line'
      ? LINEAR.line
      : strip !== undefined
        ? linearOf(ROAD_COLORS[strip])
        : LINEAR.asphalt;
  // A center mark is paint only on its dashes, as on the ribbon (6 m dashes, 6 m gaps).
  const base = strip === 'mark' && Math.floor(meters / 6) % 2 !== 0 ? LINEAR.asphalt : own;
  if (share <= 0) return base;
  // The ragged line grows in from the ribbon's end, so the first rows still match its colors.
  const ragged = share + (0.42 * (noise - 0.5) + 0.3 * edge) * smoothstep(0, 0.3, share);
  // Paint wears off over the first half; the asphalt goes to gravel, then to the end surface,
  // which has it all at the joint.
  const worn = paint ? mix(base, LINEAR.asphalt, smoothstep(0.05, 0.5, ragged)) : base;
  // In a paved place the asphalt runs to the paving's edge.
  if (end === 'asphalt') return worn;
  const gravel = smoothstep(0.25, 0.65, ragged);
  const taken = Math.max(smoothstep(0.6, 0.98, ragged), smoothstep(0.85, 1, share));
  const verge = LINEAR[end === 'dirt' ? 'verge' : 'gravel'];
  // The outer edge of the location's way: grass creeps over dirt, gravel stays gravel.
  const outer = mix(endColor, verge, 0.6 * smoothstep(0.75, 0.95, edge));
  return mix(mix(worn, LINEAR.gravel, gravel), outer, taken);
}

/** The detail code (`ROAD_DETAIL_CODES`) of a strip of the ribbon's cross section. */
function stripDetail(strip: Profile['strips'][number] | undefined): number {
  switch (strip) {
    case 'gravel':
      return ROAD_DETAIL_CODES.gravel;
    case 'dirt':
    case 'rut':
    case 'verge':
    case 'grassStrip':
      return ROAD_DETAIL_CODES.soil;
    case 'plank':
    case 'plankEdge':
      return ROAD_DETAIL_CODES.plank;
    default:
      return ROAD_DETAIL_CODES.asphalt;
  }
}

/**
 * The detail code and paint share of a vertex of an apron, as `apronColor` colors it: the
 * strip's own scan on the ribbon side, the paint wearing off first, then the asphalt's scan
 * blending into the gravel's and on into the soil of a dirt joint (or the grass that creeps over
 * its outer edge), in the same ragged line.
 */
export function apronSurface(
  strip: Profile['strips'][number] | undefined,
  end: ApronEnd,
  vertex: ApronVertex,
): { readonly detail: number; readonly paint: number } {
  const { meters, share, edge, noise } = vertex;
  const base = stripDetail(strip);
  const dash = strip !== 'mark' || Math.floor(meters / 6) % 2 === 0;
  const painted = (strip === 'line' || strip === 'mark') && dash ? 1 : 0;
  if (share <= 0) return { detail: base, paint: painted };
  const ragged = share + (0.42 * (noise - 0.5) + 0.3 * edge) * smoothstep(0, 0.3, share);
  const paint = painted * (1 - smoothstep(0.05, 0.5, ragged));
  if (end === 'asphalt') return { detail: base, paint };
  const gravel = smoothstep(0.25, 0.65, ragged);
  const taken = Math.max(smoothstep(0.6, 0.98, ragged), smoothstep(0.85, 1, share));
  const endDetail = end === 'dirt' ? ROAD_DETAIL_CODES.soil : ROAD_DETAIL_CODES.gravel;
  const outer =
    endDetail + (ROAD_DETAIL_CODES.soil - endDetail) * 0.6 * smoothstep(0.75, 0.95, edge);
  const worn = base + (ROAD_DETAIL_CODES.gravel - base) * gravel;
  return {
    detail: worn + (outer - worn) * taken,
    paint: paint * (1 - gravel) * (1 - taken),
  };
}

/** The aprons as triangles for the road mesh, in its layout (three vertices each, flat normals). */
export function buildApronMesh(aprons: readonly Apron[]): RoadMesh {
  const positions: number[] = [];
  const colors: number[] = [];
  const surfaces: number[] = [];
  for (const apron of aprons) {
    const grid = apronGrid(apron);
    const at = (row: number, column: number) => grid.vertices[row * grid.columns + column];
    for (let row = 0; row < grid.rows - 1; row += 1) {
      for (let column = 0; column < grid.columns - 1; column += 1) {
        const a = at(row, column);
        const a1 = at(row, column + 1);
        const b = at(row + 1, column);
        const b1 = at(row + 1, column + 1);
        if (a === undefined || a1 === undefined || b === undefined || b1 === undefined) continue;
        const strip = grid.strips[grid.strip[column] ?? 0];
        // Counter clockwise seen from above, as the ribbon: (a, a1, b) and (a1, b1, b).
        for (const v of [a, a1, b, a1, b1, b]) {
          const color = apronColor(strip, apron.end, v);
          const look = apronSurface(strip, apron.end, v);
          positions.push(v.x, v.y, v.z);
          colors.push(color[0], color[1], color[2]);
          surfaces.push(look.detail, v.offset, v.meters, look.paint);
        }
      }
    }
  }
  const normals: number[] = [];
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
    for (let corner = 0; corner < 3; corner += 1)
      normals.push(nx / length, ny / length, nz / length);
  }
  return {
    positions: Float32Array.from(positions),
    normals: Float32Array.from(normals),
    colors: Float32Array.from(colors),
    surface: Float32Array.from(surfaces),
  };
}

/** Two meshes of the road layout as one: one draw call. */
export function mergeRoadMeshes(a: RoadMesh, b: RoadMesh): RoadMesh {
  const join = (x: Float32Array, y: Float32Array) => {
    const out = new Float32Array(x.length + y.length);
    out.set(x, 0);
    out.set(y, x.length);
    return out;
  };
  return {
    positions: join(a.positions, b.positions),
    normals: join(a.normals, b.normals),
    colors: join(a.colors, b.colors),
    surface: join(a.surface, b.surface),
  };
}

/** The aprons as an indexed collider: shared vertices and their triangles (the drawn surface). */
export function buildApronCollider(aprons: readonly Apron[]): {
  readonly vertices: Float32Array;
  readonly indices: Uint32Array;
} {
  const vertices: number[] = [];
  const indices: number[] = [];
  for (const apron of aprons) {
    const grid = apronGrid(apron);
    const base = vertices.length / 3;
    for (const v of grid.vertices) vertices.push(v.x, v.y, v.z);
    for (let row = 0; row < grid.rows - 1; row += 1) {
      for (let column = 0; column < grid.columns - 1; column += 1) {
        const a = base + row * grid.columns + column;
        const b = a + grid.columns;
        indices.push(a, a + 1, b, a + 1, b + 1, b);
      }
    }
  }
  return { vertices: new Float32Array(vertices), indices: new Uint32Array(indices) };
}

interface ApronTriangles {
  readonly minX: number;
  readonly maxX: number;
  readonly minZ: number;
  readonly maxZ: number;
  /** x, y, z of three corners per triangle. */
  readonly corners: Float64Array;
}

const triangleCache = new Map<string, ApronTriangles>();

function trianglesOf(apron: Apron): ApronTriangles {
  const key = `${apron.lakeId}:${apron.joint}:${apron.side}:${apron.endHeight}:${apron.endWidth}:${apron.length}`;
  const cached = triangleCache.get(key);
  if (cached !== undefined) return cached;
  const grid = apronGrid(apron);
  const corners: number[] = [];
  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (const v of grid.vertices) {
    minX = Math.min(minX, v.x);
    maxX = Math.max(maxX, v.x);
    minZ = Math.min(minZ, v.z);
    maxZ = Math.max(maxZ, v.z);
  }
  const at = (row: number, column: number) => grid.vertices[row * grid.columns + column];
  for (let row = 0; row < grid.rows - 1; row += 1) {
    for (let column = 0; column < grid.columns - 1; column += 1) {
      const a = at(row, column);
      const a1 = at(row, column + 1);
      const b = at(row + 1, column);
      const b1 = at(row + 1, column + 1);
      if (a === undefined || a1 === undefined || b === undefined || b1 === undefined) continue;
      for (const v of [a, a1, b, a1, b1, b]) corners.push(v.x, v.y, v.z);
    }
  }
  const built = { minX, maxX, minZ, maxZ, corners: Float64Array.from(corners) };
  triangleCache.set(key, built);
  return built;
}

/** Height of the aprons at a point, or `-Infinity` off every apron: the surface they draw. */
export function apronSurfaceHeight(x: number, z: number, aprons: readonly Apron[]): number {
  let best = -Infinity;
  for (const apron of aprons) {
    const t = trianglesOf(apron);
    if (x < t.minX || x > t.maxX || z < t.minZ || z > t.maxZ) continue;
    const c = t.corners;
    for (let i = 0; i < c.length; i += 9) {
      const ax = c[i] ?? 0;
      const az = c[i + 2] ?? 0;
      const bx = c[i + 3] ?? 0;
      const bz = c[i + 5] ?? 0;
      const cx = c[i + 6] ?? 0;
      const cz = c[i + 8] ?? 0;
      const det = (bz - cz) * (ax - cx) + (cx - bx) * (az - cz);
      if (det === 0) continue;
      const u = ((bz - cz) * (x - cx) + (cx - bx) * (z - cz)) / det;
      const v = ((cz - az) * (x - cx) + (ax - cx) * (z - cz)) / det;
      const w = 1 - u - v;
      const slack = -1e-6;
      if (u < slack || v < slack || w < slack) continue;
      best = Math.max(best, u * (c[i + 1] ?? 0) + v * (c[i + 4] ?? 0) + w * (c[i + 7] ?? 0));
    }
  }
  return best;
}
