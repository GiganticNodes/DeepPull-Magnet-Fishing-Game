import { LAKE_IDS, forLake, type LakeId, type PerLake } from './types.ts';
import { GRID_SIZE } from './world.ts';

/**
 * The fishing locations built in Blender (ADR 0008): the four lakes and the decorative creek
 * under the weight limited bridge of the Village Pond road. One definition for the asset
 * pipeline, which checks each `layout.json` and ships it, and for the game, which reads the
 * shipped layout: the slugs, the numbers of the lake site frame, the layout contract, and the
 * format of the shipped file.
 *
 * Coordinates are game coordinates in the location frame, y up: `across` is positive to the
 * right as seen from the road landing, `up` is height, and `toward` is positive toward the far
 * shore. The game places a point at `site.center + right * across + forward * toward`.
 */

// The locations.

export const LOCATION_SLUGS = [
  'village-pond',
  'forest-lake',
  'city-river',
  'quarry-lake',
  'bridge-creek',
] as const;

export type LocationSlug = (typeof LOCATION_SLUGS)[number];

/** The location of each lake, in lake order. */
export const LAKE_LOCATION_SLUGS: PerLake<LocationSlug> = [
  'village-pond',
  'forest-lake',
  'city-river',
  'quarry-lake',
];

/** The creek under the weight limited bridge of the Village Pond road. */
export const BRIDGE_CREEK = 'bridge-creek' satisfies LocationSlug;

export function isLocationSlug(value: string): value is LocationSlug {
  return (LOCATION_SLUGS as readonly string[]).includes(value);
}

/** The location of a lake. */
export function lakeLocationSlug(lakeId: LakeId): LocationSlug {
  return forLake(LAKE_LOCATION_SLUGS, lakeId);
}

/** The lake a location belongs to; undefined for Bridge Creek. */
export function lakeOfLocation(slug: LocationSlug): LakeId | undefined {
  return LAKE_IDS.find((lakeId) => lakeLocationSlug(lakeId) === slug);
}

/** How a location's frame is anchored: at a lake site, or on the bridge span of a road. */
export type LocationFrameKind = 'lake-site' | 'bridge-span';

export function locationFrameKind(slug: LocationSlug): LocationFrameKind {
  return lakeOfLocation(slug) === undefined ? 'bridge-span' : 'lake-site';
}

// The lake site frame, the same at the four lakes.

/** Side of one fishing cell on the water. */
export const LAKE_CELL_METERS = 3;
/** Side of the fishing grid, the core square of a lake location. */
export const LAKE_SIZE_METERS = GRID_SIZE * LAKE_CELL_METERS;
/**
 * Radius of a location around its frame origin: nothing stands outside it, and its ground meets
 * the region terrain there.
 */
export const LAKE_AREA_RADIUS_METERS = 75;
/** The water surface of every lake, a little below the flat ground of its area. */
export const WATER_LEVEL = -0.5;
/** From the end of the road (the landing) to the near shore of the grid. */
export const LANDING_TO_SHORE_METERS = 14;

/** The wide asphalt road. */
export const WIDE_ROAD_METERS = 7;
/** The forest track to Forest Lake (PRD 5.1): one lane, starter car and pickup only. */
export const NARROW_ROAD_METERS = 3.6;
/** The old weight limited bridge on the way to Village Pond (PRD 5.1). */
export const BRIDGE_ROAD_METERS = 4.6;
/** The lakes whose road narrows to the forest track before the landing. */
export const NARROW_ROAD_LAKES: ReadonlySet<LakeId> = new Set<LakeId>([2]);

/** The width of a lake's road at its landing. */
export function landingRoadWidth(lakeId: LakeId): number {
  return NARROW_ROAD_LAKES.has(lakeId) ? NARROW_ROAD_METERS : WIDE_ROAD_METERS;
}

/**
 * The numbers of the lake site frame. The fishing spot is not fixed: each location's design
 * prompt places it (`reference/design-prompt.md`) inside the area and outside the core square,
 * on land or on a structure that reaches over the water (the Village Pond jetty, the City River
 * dock), with an optional `up` for the height of a deck.
 */
export const LAKE_FRAME = {
  /** Half side of the core square: 12 x 12 cells of 3 m, which must all be open water. */
  coreHalf: LAKE_SIZE_METERS / 2,
  waterLevel: WATER_LEVEL,
  /** Nothing may stand outside this radius; the ground meets the region terrain there. */
  areaRadius: LAKE_AREA_RADIUS_METERS,
  /** The road landing; the clear road corridor runs from here to the area edge. */
  landingToward: -(LAKE_SIZE_METERS / 2 + LANDING_TO_SHORE_METERS),
  /** Shoulder on each side of the road inside the corridor. */
  roadShoulder: 1.5,
} as const;

/**
 * The creek of Bridge Creek leaves the area along `across`, straight. Where it crosses the area
 * edge its ground lies between these `toward` values (a bed about 6 m wide in a cut of up to
 * 8 m); beyond them its banks are level with the region at height 0.
 */
export const CREEK_TOWARD_METERS: readonly [number, number] = [-5, 5];

export interface ScaleRange {
  readonly min: number;
  readonly max: number;
}

/**
 * The uniform scale living things and stones may take, from the hard constraints of the design
 * prompts: trees 0.9 to 1.4, bushes 0.8 to 1.6, rocks and boulders up to 1.6, reeds, lily pads,
 * and tufts 0.7 to 1.3. Boulders go down to 0.15 because the Village Pond and Bridge Creek
 * prompts ask for pebbles and stone lines of boulders at 0.15 to 0.4. Every other asset (built
 * props, animals) keeps scale 1.
 */
const TREES: ScaleRange = { min: 0.9, max: 1.4 };
export const SCALE_RANGES: ReadonlyMap<string, ScaleRange> = new Map([
  ['A-008', TREES], // broadleaf tree
  ['A-009', TREES], // willow tree by the water
  ['B-075', TREES], // pine tree
  ['B-076', TREES], // birch tree
  ['A-010', { min: 0.8, max: 1.6 }], // bush
  ['A-013', { min: 0.15, max: 1.6 }], // boulder, also the pebbles of the prompts
  ['A-014', { min: 0.5, max: 1.6 }], // rock cluster
  ['A-011', { min: 0.7, max: 1.3 }], // reed and cattail clump
  ['A-012', { min: 0.7, max: 1.3 }], // lily pads with flower
  ['A-015', { min: 0.7, max: 1.3 }], // grass and wildflower tuft
]);

/**
 * Assets the player stands on or walks against, and the road crosses: decks, pads, the bridge,
 * shore modules. The game gives them colliders; the pipeline measures the road over them.
 */
export const STRUCTURE_ASSETS: ReadonlySet<string> = new Set([
  'A-001', // Village Pond jetty
  'A-002', // Village Pond shore module
  'A-003', // the old weight limited bridge
  'A-031', // City River dock
  'A-032', // City River crane pad
  'B-070', // Forest Lake shore module
  'B-071', // City River embankment module
  'B-072', // Quarry Lake shore module
  'B-086', // Quarry Lake crane pad
]);

// The layout contract.

/** One point of a cross section or a road profile: `toward` and `up` in meters. */
export type SectionPoint = readonly [toward: number, up: number];

export type Point2 = readonly [number, number];

/**
 * A river that runs straight through a lake location along `across` and leaves the area at both
 * ends (City River): its ground has the same cross section at every `across`, so the game can
 * continue it past the area.
 */
export interface LocationRiver {
  readonly axis: 'across';
  /** The ground from one bank to the other, `toward` increasing; both ends at up 0. */
  readonly crossSection: readonly SectionPoint[];
}

/** Where the bridge span frame sits on the Village Pond road, in road meters from Town. */
export interface LocationSpan {
  readonly roadMeters: readonly [start: number, end: number];
  readonly middleMeters: number;
}

export interface LayoutPlacement {
  readonly asset: string;
  readonly slug: string;
  readonly across: number;
  readonly up: number;
  readonly toward: number;
  /** Radians about the up axis; 0 means the asset's own front faces the road landing. */
  readonly rotationY: number;
  readonly scale: number;
}

/** Where the angler stands to cast. `up` is the height of a deck above the ground, 0 on land. */
export interface FishingSpot {
  readonly across: number;
  readonly toward: number;
  readonly up: number;
}

export interface LocationLayout {
  readonly location: LocationSlug;
  readonly lakeId: LakeId | null;
  readonly frame: LocationFrameKind;
  readonly units: 'm';
  readonly ground: string;
  readonly water: { readonly level: number; readonly outline: readonly Point2[] };
  readonly fishingSpot: FishingSpot | null;
  /** City River only; null elsewhere. */
  readonly river: LocationRiver | null;
  /** Bridge Creek only; null elsewhere. */
  readonly span: LocationSpan | null;
  readonly placements: readonly LayoutPlacement[];
}

// The shipped layout: what the pipeline writes to `/assets/locations/<slug>.json`.

/**
 * The span of Bridge Creek as shipped: with the surface the road follows over it, measured by
 * the asset pipeline along the road's center line on the location's ground and bridge.
 */
export interface ShippedSpan extends LocationSpan {
  /** [toward, up] from one end of the span to the other, `toward` increasing. */
  readonly profile: readonly SectionPoint[];
  /** The roadway through the bridge, measured on the bridge's own triangles. */
  readonly clearance: SpanClearance;
}

/**
 * The roadway through the bridge of Bridge Creek, measured by the asset pipeline on the bridge's
 * triangles in the location frame (meters): the deck the road crosses, the clear width between
 * the nearest structure on either side of the road (guardrails, trusses, a sign) from just above
 * the deck up to the clear height, the clear height from the deck to the lowest structure over
 * that width (the portal bracing), and the stretch along the road (`from` to `to`, in `toward`)
 * where structure stands over the roadway.
 */
export interface SpanClearance {
  readonly deckTop: number;
  readonly width: number;
  readonly height: number;
  readonly from: number;
  readonly to: number;
}

/**
 * The ground across the creek where it leaves Bridge Creek, measured by the asset pipeline on
 * the location's ground along the area edge (each `toward` where its line crosses the circle):
 * at negative `across` (left) and positive `across` (right), [toward, up] with `toward`
 * increasing over `CREEK_TOWARD_METERS`. A channel strip that starts on the circle with it
 * meets the ground without a step.
 */
export interface CreekEnds {
  readonly left: readonly SectionPoint[];
  readonly right: readonly SectionPoint[];
}

/** One placement of a shipped location, with the slot it fills and the model the game loads. */
export interface ShippedPlacement extends LayoutPlacement {
  readonly slot: string | null;
  readonly model: string;
}

export interface ShippedLocation extends Omit<LocationLayout, 'span' | 'placements'> {
  /** Site path of the ground GLB. */
  readonly groundModel: string;
  /** Bridge Creek only; null elsewhere. */
  readonly span: ShippedSpan | null;
  /** Bridge Creek only; null elsewhere. */
  readonly creek: CreekEnds | null;
  readonly placements: readonly ShippedPlacement[];
}

export interface LayoutIssue {
  readonly severity: 'error' | 'warning';
  /** JSON path of the value, for example `placements[3].scale`. */
  readonly path: string;
  readonly message: string;
}

export interface LayoutContext {
  /**
   * The asset folder slug of an asset id, or undefined for an id the manifest does not know.
   * Without it (the game, which has no generation manifest), the folder of a placement is not
   * checked.
   */
  readonly assetSlugOf?: (assetId: string) => string | undefined;
}

const FORBIDDEN_TEXT = String.fromCodePoint(0x2014);
const EPSILON = 1e-6;
/** The site path of a model the game loads. */
const MODEL_URL = /^\/assets\/models\/[a-z0-9/-]+\.glb$/;
/** A measured creek bank may lie this far from the region's height 0 where it meets it. */
const BANK_TOLERANCE_METERS = 0.05;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

const TOP_LEVEL_KEYS = new Set([
  'location',
  'lakeId',
  'frame',
  'units',
  'ground',
  'water',
  'fishingSpot',
  'river',
  'span',
  'placements',
]);
const SHIPPED_TOP_LEVEL_KEYS = new Set([...TOP_LEVEL_KEYS, 'groundModel', 'creek']);
const PLACEMENT_KEYS = new Set([
  'asset',
  'slug',
  'across',
  'up',
  'toward',
  'rotationY',
  'scale',
  'note',
]);
const SHIPPED_PLACEMENT_KEYS = new Set([...PLACEMENT_KEYS, 'slot', 'model']);

/** Signed area of a polygon (shoelace), positive for counter clockwise. */
export function polygonArea(points: readonly Point2[]): number {
  let area = 0;
  for (let i = 0; i < points.length; i += 1) {
    const [x1, y1] = points[i] ?? [0, 0];
    const [x2, y2] = points[(i + 1) % points.length] ?? [0, 0];
    area += x1 * y2 - x2 * y1;
  }
  return area / 2;
}

/** True when the point lies inside the polygon or on its boundary. */
export function pointInPolygon(point: Point2, polygon: readonly Point2[]): boolean {
  const [px, py] = point;
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i, i += 1) {
    const [xi, yi] = polygon[i] ?? [0, 0];
    const [xj, yj] = polygon[j] ?? [0, 0];
    // On the boundary: collinear and within the segment's box.
    const cross = (xj - xi) * (py - yi) - (yj - yi) * (px - xi);
    if (
      Math.abs(cross) <= EPSILON &&
      px >= Math.min(xi, xj) - EPSILON &&
      px <= Math.max(xi, xj) + EPSILON &&
      py >= Math.min(yi, yj) - EPSILON &&
      py <= Math.max(yi, yj) + EPSILON
    ) {
      return true;
    }
    if (yi > py !== yj > py && px < ((xj - xi) * (py - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

function orientation(a: Point2, b: Point2, c: Point2): number {
  const value = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
  return Math.abs(value) <= EPSILON ? 0 : Math.sign(value);
}

/** True when two segments cross at a point inside both (touching ends do not count). */
export function segmentsCross(a: Point2, b: Point2, c: Point2, d: Point2): boolean {
  const o1 = orientation(a, b, c);
  const o2 = orientation(a, b, d);
  const o3 = orientation(c, d, a);
  const o4 = orientation(c, d, b);
  return o1 * o2 < 0 && o3 * o4 < 0;
}

/**
 * True when the closed polygon contains the axis aligned square |x|, |y| <= half: every corner
 * inside, no polygon vertex inside the square, and no polygon edge crossing a square edge.
 */
export function polygonContainsSquare(polygon: readonly Point2[], half: number): boolean {
  const corners: Point2[] = [
    [-half, -half],
    [half, -half],
    [half, half],
    [-half, half],
  ];
  if (!corners.every((corner) => pointInPolygon(corner, polygon))) return false;
  if (polygon.some(([x, y]) => Math.abs(x) < half - EPSILON && Math.abs(y) < half - EPSILON)) {
    return false;
  }
  for (let i = 0; i < polygon.length; i += 1) {
    const a = polygon[i] ?? [0, 0];
    const b = polygon[(i + 1) % polygon.length] ?? [0, 0];
    for (let k = 0; k < corners.length; k += 1) {
      const c = corners[k] ?? [0, 0];
      const d = corners[(k + 1) % corners.length] ?? [0, 0];
      if (segmentsCross(a, b, c, d)) return false;
    }
  }
  return true;
}

function readOutline(value: unknown, issues: LayoutIssue[]): Point2[] | undefined {
  if (!Array.isArray(value)) {
    issues.push({
      severity: 'error',
      path: 'water.outline',
      message: 'must be an array of [across, toward] points.',
    });
    return undefined;
  }
  const points: Point2[] = [];
  for (const [index, point] of value.entries()) {
    const [across, toward] = Array.isArray(point) ? (point as unknown[]) : [];
    if (
      !Array.isArray(point) ||
      point.length !== 2 ||
      !isFiniteNumber(across) ||
      !isFiniteNumber(toward)
    ) {
      issues.push({
        severity: 'error',
        path: `water.outline[${index}]`,
        message: 'must be a pair of finite numbers [across, toward].',
      });
      return undefined;
    }
    points.push([across, toward]);
  }
  // A closed polygon may repeat its first point at the end.
  const [firstAcross, firstToward] = points[0] ?? [Number.NaN, Number.NaN];
  const [lastAcross, lastToward] = points.at(-1) ?? [Number.NaN, Number.NaN];
  if (points.length > 1 && firstAcross === lastAcross && firstToward === lastToward) points.pop();
  if (points.length < 3) {
    issues.push({
      severity: 'error',
      path: 'water.outline',
      message: 'needs at least three distinct points.',
    });
    return undefined;
  }
  if (Math.abs(polygonArea(points)) <= EPSILON) {
    issues.push({ severity: 'error', path: 'water.outline', message: 'encloses no area.' });
    return undefined;
  }
  return points;
}

/**
 * Reads a list of [toward, up] points with `toward` never decreasing. Undefined (and an error
 * at `path`) for anything else.
 */
function readSection(
  value: unknown,
  path: string,
  minimum: number,
  issues: LayoutIssue[],
): SectionPoint[] | undefined {
  if (!Array.isArray(value) || value.length < minimum) {
    issues.push({
      severity: 'error',
      path,
      message: `must be an array of at least ${minimum} [toward, up] points.`,
    });
    return undefined;
  }
  const points: SectionPoint[] = [];
  for (const [index, point] of value.entries()) {
    const [toward, up] = Array.isArray(point) ? (point as unknown[]) : [];
    if (
      !Array.isArray(point) ||
      point.length !== 2 ||
      !isFiniteNumber(toward) ||
      !isFiniteNumber(up)
    ) {
      issues.push({
        severity: 'error',
        path: `${path}[${index}]`,
        message: 'must be a pair of finite numbers [toward, up].',
      });
      return undefined;
    }
    const previous = points.at(-1);
    if (previous !== undefined && toward < previous[0] - EPSILON) {
      issues.push({
        severity: 'error',
        path: `${path}[${index}]`,
        message: 'must not lie before the point ahead of it.',
      });
      return undefined;
    }
    points.push([toward, up]);
  }
  return points;
}

interface ReadOptions {
  /** Reads the shipped file: its model paths and the pipeline's measurements are required. */
  readonly shipped: boolean;
}

function readPlacement(
  value: unknown,
  index: number,
  frame: LocationFrameKind,
  roadHalfWidth: number | undefined,
  context: LayoutContext,
  options: ReadOptions,
  issues: LayoutIssue[],
): ShippedPlacement | undefined {
  const at = `placements[${index}]`;
  const errorAt = (key: string, message: string) => {
    issues.push({ severity: 'error', path: `${at}${key === '' ? '' : `.${key}`}`, message });
  };
  if (!isRecord(value)) {
    errorAt('', 'must be an object.');
    return undefined;
  }
  const keys = options.shipped ? SHIPPED_PLACEMENT_KEYS : PLACEMENT_KEYS;
  for (const key of Object.keys(value)) {
    if (!keys.has(key)) {
      issues.push({
        severity: 'warning',
        path: `${at}.${key}`,
        message: 'is not part of the contract and is dropped.',
      });
    }
  }
  const { asset, slug, across, up, toward, rotationY, scale, note, slot, model } = value;
  let valid = true;
  if (typeof asset !== 'string' || !/^[ABC]-\d{3}$/.test(asset)) {
    errorAt('asset', 'must be a manifest asset id such as "A-001".');
    valid = false;
  } else if (context.assetSlugOf !== undefined) {
    const folder = context.assetSlugOf(asset);
    if (folder === undefined) {
      errorAt('asset', `${asset} is not in the generation manifest.`);
      valid = false;
    } else if (slug !== folder) {
      errorAt('slug', `must be "${folder}", the folder of ${asset}.`);
      valid = false;
    }
  }
  if (typeof slug !== 'string' || slug === '') {
    errorAt('slug', 'must be the asset folder name.');
    valid = false;
  }
  for (const [key, number] of Object.entries({ across, up, toward, rotationY, scale })) {
    if (!isFiniteNumber(number)) {
      errorAt(key, 'must be a finite number.');
      valid = false;
    }
  }
  if (isFiniteNumber(scale) && scale <= 0) {
    errorAt('scale', 'must be positive.');
    valid = false;
  }
  if (note !== undefined && typeof note !== 'string')
    errorAt('note', 'must be a string when present.');
  if (typeof note === 'string' && note.includes(FORBIDDEN_TEXT)) {
    issues.push({
      severity: 'warning',
      path: `${at}.note`,
      message: 'contains an em dash; notes are not shipped, but fix the source (CLAUDE.md 11).',
    });
  }
  if (options.shipped) {
    if (slot !== null && typeof slot !== 'string') {
      errorAt('slot', 'must be a model slot id or null.');
      valid = false;
    }
    if (typeof model !== 'string' || !MODEL_URL.test(model)) {
      errorAt('model', 'must be the path of a GLB under /assets/models/.');
      valid = false;
    }
  }
  if (!valid || typeof asset !== 'string' || typeof slug !== 'string') return undefined;

  const placement: ShippedPlacement = {
    asset,
    slug,
    slot: typeof slot === 'string' ? slot : null,
    model: typeof model === 'string' ? model : '',
    across: across as number,
    up: up as number,
    toward: toward as number,
    rotationY: rotationY as number,
    scale: scale as number,
  };

  const range = SCALE_RANGES.get(asset);
  if (range !== undefined) {
    if (placement.scale < range.min - EPSILON || placement.scale > range.max + EPSILON) {
      errorAt('scale', `must be from ${range.min} to ${range.max} for ${asset}.`);
    }
  } else if (Math.abs(placement.scale - 1) > EPSILON) {
    errorAt('scale', 'must be 1: only living things and stones may vary their scale.');
  }

  if (frame === 'lake-site') {
    const { coreHalf, areaRadius, landingToward } = LAKE_FRAME;
    if (Math.abs(placement.across) < coreHalf && Math.abs(placement.toward) < coreHalf) {
      errorAt(
        '',
        `stands inside the core square (|across|, |toward| < ${coreHalf} m), which must stay open water.`,
      );
    }
    if (Math.hypot(placement.across, placement.toward) > areaRadius + EPSILON) {
      errorAt('', `stands outside the area radius of ${areaRadius} m.`);
    }
    if (
      roadHalfWidth !== undefined &&
      Math.abs(placement.across) < roadHalfWidth &&
      placement.toward <= landingToward &&
      placement.toward >= -areaRadius
    ) {
      errorAt(
        '',
        'stands in the road corridor from the landing to the area edge, which must stay clear.',
      );
    }
  } else if (Math.hypot(placement.across, placement.toward) > LAKE_AREA_RADIUS_METERS + EPSILON) {
    errorAt('', `stands outside the area radius of ${LAKE_AREA_RADIUS_METERS} m.`);
  }
  return placement;
}

/**
 * The optional river of a lake location: `axis` "across" and a cross section of [toward, up]
 * points with toward never decreasing and both ends at up 0, so a continuation meets the flat
 * region terrain. Keys other than these (notes, bands, open ends) are descriptive and dropped.
 */
function readRiver(
  value: unknown,
  frame: LocationFrameKind,
  issues: LayoutIssue[],
): LocationRiver | null {
  if (value === undefined || value === null) return null;
  const error = (path: string, message: string) => {
    issues.push({ severity: 'error', path, message });
  };
  if (frame !== 'lake-site') {
    error('river', 'is only allowed in a lake location.');
    return null;
  }
  if (!isRecord(value)) {
    error('river', 'must be an object with axis and crossSection.');
    return null;
  }
  if (value.axis !== 'across') error('river.axis', 'must be "across".');
  const keys = value.crossSectionKeys;
  if (
    keys !== undefined &&
    !(Array.isArray(keys) && keys.length === 2 && keys[0] === 'toward' && keys[1] === 'up')
  ) {
    error('river.crossSectionKeys', 'must be ["toward", "up"] when present.');
  }
  const points = readSection(value.crossSection, 'river.crossSection', 2, issues);
  if (points === undefined) return null;
  const first = points[0];
  const last = points.at(-1);
  if (
    first === undefined ||
    last === undefined ||
    Math.abs(first[1]) > EPSILON ||
    Math.abs(last[1]) > EPSILON
  ) {
    error('river.crossSection', 'must start and end at up 0, where it meets the region terrain.');
    return null;
  }
  if (value.axis !== 'across') return null;
  return { axis: 'across', crossSection: points };
}

/**
 * The span of the bridge span frame: road meters from Town and their middle; in the shipped
 * file also the measured road profile over it.
 */
function readSpan(
  value: unknown,
  frame: LocationFrameKind,
  options: ReadOptions,
  issues: LayoutIssue[],
): ShippedSpan | null {
  const error = (path: string, message: string) => {
    issues.push({ severity: 'error', path, message });
  };
  if (value === undefined || value === null) {
    if (options.shipped && frame === 'bridge-span') {
      error('span', 'must be the span of the bridge with its measured road profile.');
    }
    return null;
  }
  if (frame !== 'bridge-span') {
    error('span', 'is only allowed in the bridge span frame.');
    return null;
  }
  const meters = isRecord(value) ? value.roadMeters : undefined;
  const middle = isRecord(value) ? value.middleMeters : undefined;
  const [start, end] = Array.isArray(meters) ? (meters as unknown[]) : [];
  if (
    !Array.isArray(meters) ||
    meters.length !== 2 ||
    !isFiniteNumber(start) ||
    !isFiniteNumber(end) ||
    !isFiniteNumber(middle)
  ) {
    error('span', 'must be { roadMeters: [start, end], middleMeters } with finite numbers.');
    return null;
  }
  if (!(start < end) || Math.abs(middle - (start + end) / 2) > EPSILON) {
    error('span', 'must run forward (start < end) with middleMeters halfway between.');
    return null;
  }
  let profile: SectionPoint[] = [];
  let clearance: SpanClearance = NO_CLEARANCE;
  if (options.shipped) {
    const read = readSection(
      isRecord(value) ? value.profile : undefined,
      'span.profile',
      2,
      issues,
    );
    if (read === undefined) return null;
    profile = read;
    const measured = readClearance(isRecord(value) ? value.clearance : undefined, issues);
    if (measured === undefined) return null;
    clearance = measured;
  }
  return { roadMeters: [start, end], middleMeters: middle, profile, clearance };
}

/** The clearance of a span that was not measured: the layouts of the Blender lanes. */
const NO_CLEARANCE: SpanClearance = { deckTop: 0, width: 0, height: 0, from: 0, to: 0 };

/** The measured roadway through the bridge: finite numbers, a positive box, `from` before `to`. */
function readClearance(value: unknown, issues: LayoutIssue[]): SpanClearance | undefined {
  const fields = ['deckTop', 'width', 'height', 'from', 'to'] as const;
  if (!isRecord(value) || !fields.every((field) => isFiniteNumber(value[field]))) {
    issues.push({
      severity: 'error',
      path: 'span.clearance',
      message: 'must be { deckTop, width, height, from, to } with finite numbers.',
    });
    return undefined;
  }
  const clearance: SpanClearance = {
    deckTop: value.deckTop as number,
    width: value.width as number,
    height: value.height as number,
    from: value.from as number,
    to: value.to as number,
  };
  if (!(clearance.width > 0 && clearance.height > 0 && clearance.from < clearance.to)) {
    issues.push({
      severity: 'error',
      path: 'span.clearance',
      message: 'must have a positive width and height and run forward (from < to).',
    });
    return undefined;
  }
  return clearance;
}

/** The measured creek ends of the shipped Bridge Creek: both banks at the region's height. */
function readCreek(
  value: unknown,
  frame: LocationFrameKind,
  options: ReadOptions,
  issues: LayoutIssue[],
): CreekEnds | null {
  const error = (path: string, message: string) => {
    issues.push({ severity: 'error', path, message });
  };
  if (!options.shipped) return null;
  if (frame !== 'bridge-span') {
    if (value !== undefined && value !== null) error('creek', 'is only allowed at Bridge Creek.');
    return null;
  }
  if (!isRecord(value)) {
    error('creek', 'must hold the measured cross sections { left, right } of the creek ends.');
    return null;
  }
  const ends: Partial<Record<'left' | 'right', SectionPoint[]>> = {};
  for (const side of ['left', 'right'] as const) {
    const section = readSection(value[side], `creek.${side}`, 2, issues);
    if (section === undefined) return null;
    const first = section[0];
    const last = section.at(-1);
    if (
      first === undefined ||
      last === undefined ||
      Math.abs(first[1]) > BANK_TOLERANCE_METERS ||
      Math.abs(last[1]) > BANK_TOLERANCE_METERS
    ) {
      error(
        `creek.${side}`,
        `must start and end within ${BANK_TOLERANCE_METERS} m of up 0, where it meets the region terrain.`,
      );
      return null;
    }
    ends[side] = section;
  }
  const { left, right } = ends;
  return left === undefined || right === undefined ? null : { left, right };
}

function readLayout(
  raw: unknown,
  slug: LocationSlug,
  context: LayoutContext,
  options: ReadOptions,
): { readonly layout: ShippedLocation | undefined; readonly issues: readonly LayoutIssue[] } {
  const issues: LayoutIssue[] = [];
  const error = (path: string, message: string) => {
    issues.push({ severity: 'error', path, message });
  };
  if (!isRecord(raw)) {
    error('', 'The layout must be a JSON object.');
    return { layout: undefined, issues };
  }
  const topLevel = options.shipped ? SHIPPED_TOP_LEVEL_KEYS : TOP_LEVEL_KEYS;
  for (const key of Object.keys(raw)) {
    if (!topLevel.has(key)) {
      issues.push({
        severity: 'warning',
        path: key,
        message: 'is not part of the contract and is dropped.',
      });
    }
  }

  const frame = locationFrameKind(slug);
  if (raw.location !== slug) error('location', `must be "${slug}", the folder name.`);
  if (raw.frame !== frame) error('frame', `must be "${frame}" for ${slug}.`);
  if (raw.units !== 'm') error('units', 'must be "m".');
  if (raw.ground !== slug) error('ground', `must be "${slug}", the name of the location GLB.`);
  let groundModel = '';
  if (options.shipped) {
    if (typeof raw.groundModel !== 'string' || !MODEL_URL.test(raw.groundModel)) {
      error('groundModel', 'must be the path of a GLB under /assets/models/.');
    } else {
      groundModel = raw.groundModel;
    }
  }

  const lakeId = lakeOfLocation(slug) ?? null;
  if (frame === 'lake-site') {
    if (raw.lakeId !== lakeId) error('lakeId', `must be ${lakeId}, the lake id of ${slug}.`);
  } else if (raw.lakeId !== undefined && raw.lakeId !== null) {
    error('lakeId', 'must be absent or null outside a lake.');
  }

  let water: LocationLayout['water'] | undefined;
  if (!isRecord(raw.water)) {
    error('water', 'must be an object with level and outline.');
  } else {
    const { level } = raw.water;
    const outline = readOutline(raw.water.outline, issues);
    if (!isFiniteNumber(level)) error('water.level', 'must be a finite number.');
    else if (frame === 'lake-site' && Math.abs(level - LAKE_FRAME.waterLevel) > EPSILON) {
      error('water.level', `must be ${LAKE_FRAME.waterLevel}, the water level of every lake.`);
    }
    if (
      outline !== undefined &&
      frame === 'lake-site' &&
      !polygonContainsSquare(outline, LAKE_FRAME.coreHalf)
    ) {
      error(
        'water.outline',
        `must contain the whole core square |across|, |toward| <= ${LAKE_FRAME.coreHalf} m.`,
      );
    }
    if (outline !== undefined && isFiniteNumber(level)) water = { level, outline };
  }

  let fishingSpot: LocationLayout['fishingSpot'] = null;
  if (frame === 'bridge-span') {
    if (raw.fishingSpot !== undefined && raw.fishingSpot !== null) {
      error('fishingSpot', 'must be absent or null outside a lake.');
    }
  } else {
    const spot = raw.fishingSpot;
    const up = isRecord(spot) ? (spot.up ?? 0) : 0;
    if (
      !isRecord(spot) ||
      !isFiniteNumber(spot.across) ||
      !isFiniteNumber(spot.toward) ||
      !isFiniteNumber(up)
    ) {
      error('fishingSpot', 'must be { across, toward } (and an optional up) with finite numbers.');
    } else {
      fishingSpot = { across: spot.across, toward: spot.toward, up };
      const { coreHalf, areaRadius } = LAKE_FRAME;
      // On land or on a structure that reaches over the water, never on a cell of the grid.
      if (
        Math.abs(spot.across) < coreHalf - EPSILON &&
        Math.abs(spot.toward) < coreHalf - EPSILON
      ) {
        error(
          'fishingSpot',
          `must lie outside the core square (|across|, |toward| < ${coreHalf} m), which is the open water of the grid.`,
        );
      }
      if (Math.hypot(spot.across, spot.toward) > areaRadius + EPSILON) {
        error('fishingSpot', `must lie inside the area radius of ${areaRadius} m.`);
      }
    }
  }

  const river = readRiver(raw.river, frame, issues);
  const span = readSpan(raw.span, frame, options, issues);
  const creek = readCreek(raw.creek, frame, options, issues);

  const placements: ShippedPlacement[] = [];
  if (!Array.isArray(raw.placements)) {
    error('placements', 'must be an array.');
  } else {
    const roadHalfWidth =
      lakeId === null ? undefined : landingRoadWidth(lakeId) / 2 + LAKE_FRAME.roadShoulder;
    for (const [index, value] of raw.placements.entries()) {
      const placement = readPlacement(value, index, frame, roadHalfWidth, context, options, issues);
      if (placement !== undefined) placements.push(placement);
    }
    if (raw.placements.length === 0) {
      issues.push({
        severity: 'warning',
        path: 'placements',
        message: 'is empty: the location shows only its ground.',
      });
    }
  }

  if (issues.some((issue) => issue.severity === 'error') || water === undefined) {
    return { layout: undefined, issues };
  }
  return {
    layout: {
      location: slug,
      lakeId,
      frame,
      units: 'm',
      ground: slug,
      groundModel,
      water,
      fishingSpot,
      river,
      span,
      creek,
      placements,
    },
    issues,
  };
}

/**
 * Validates a parsed `layout.json` of the Blender lanes against the contract. Returns the
 * normalized layout when it has no errors; warnings never block a layout.
 */
export function validateLocationLayout(
  raw: unknown,
  slug: LocationSlug,
  context: LayoutContext = {},
): { readonly layout: LocationLayout | undefined; readonly issues: readonly LayoutIssue[] } {
  const { layout, issues } = readLayout(raw, slug, context, { shipped: false });
  if (layout === undefined) return { layout: undefined, issues };
  const span: LocationSpan | null =
    layout.span === null
      ? null
      : { roadMeters: layout.span.roadMeters, middleMeters: layout.span.middleMeters };
  return {
    layout: {
      location: layout.location,
      lakeId: layout.lakeId,
      frame: layout.frame,
      units: layout.units,
      ground: layout.ground,
      water: layout.water,
      fishingSpot: layout.fishingSpot,
      river: layout.river,
      span,
      placements: layout.placements.map((placement) => ({
        asset: placement.asset,
        slug: placement.slug,
        across: placement.across,
        up: placement.up,
        toward: placement.toward,
        rotationY: placement.rotationY,
        scale: placement.scale,
      })),
    },
    issues,
  };
}

/**
 * Reads a shipped location file (`/assets/locations/<slug>.json`): the same contract as the
 * Blender layout, plus the ground model, the model of every placement, and at Bridge Creek the
 * measured road profile over the span and the creek ends. The asset pipeline checks every file
 * it writes with it, and the game reads the file with it.
 */
export function parseShippedLocation(
  raw: unknown,
  slug: LocationSlug,
  context: LayoutContext = {},
): { readonly location: ShippedLocation | undefined; readonly issues: readonly LayoutIssue[] } {
  const { layout, issues } = readLayout(raw, slug, context, { shipped: true });
  return { location: layout, issues };
}
