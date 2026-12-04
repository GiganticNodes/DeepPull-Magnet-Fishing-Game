import { heightRange, type SolidGeometry } from './solid-shapes.ts';

/**
 * The solid parts of a building measured as terraces (off chain, presentation only): a building
 * is walked on as much as it is walked into. Its steps, slabs, kerbs, and islands are surfaces
 * the player climbs, and its walls, posts, pumps, and columns stop the player and the vehicle,
 * while the room under a canopy or a portico stays open. One convex outline (`solid-rules.ts`
 * `walls`) cannot say that: it would wall off a fuel station's forecourt and leave a museum's
 * lowest steps without a surface, so the player sank into them.
 *
 * The model's footprint is cut into square cells. Each cell stands as a column from the base to
 * the height of what a walker stands on there: the highest surface under the cell's center that
 * has room above it (`headroom`) free of anything that rises more than a step (`climb`) above
 * it. A cell inside a wall, a post, or a pump has no such surface below the top of that part, so
 * its column reaches the part's top. Columns of the same height merge into boxes, so a slab is
 * one box, a flight of steps a box per step, and the walls a few tall boxes. Pure and
 * deterministic, in the model's own frame (meters, +Y up, the base at y 0).
 */

export interface TerraceRule {
  /** Edge of a cell, in meters: the most a box edge lies off the model's edge is half of it. */
  readonly cell: number;
  /** The highest rise that is a step, not a wall: the autostep of the walk. */
  readonly climb: number;
  /** The free room above a surface for it to be stood on, under a counter or a lintel. */
  readonly headroom: number;
  /**
   * Ramps for the vehicle onto low floors that face open ground (a forecourt slab): the
   * highest floor that gets one, and how far out it reaches. None when undefined.
   */
  readonly ramp?: { readonly maxHeight: number; readonly length: number };
}

/** A column of cells merged into a box in the model's frame, from the base to `top`. */
export interface TerraceBox {
  readonly minX: number;
  readonly maxX: number;
  readonly minZ: number;
  readonly maxZ: number;
  readonly bottom: number;
  readonly top: number;
  /** True for a part the walker cannot climb onto from the ground around it (a wall, a post). */
  readonly wall: boolean;
}

/** A wedge for the wheels from the ground up to a floor's edge: x, y, z per point. */
export interface TerraceRamp {
  readonly points: Float32Array;
}

export interface Terraces {
  readonly boxes: readonly TerraceBox[];
  readonly ramps: readonly TerraceRamp[];
  /** Wedges for the walk over the risers of steps, kerbs, and slabs (`STAIR_SLOPE`). */
  readonly stairs: readonly TerraceRamp[];
}

/** Heights are read in bands of this many meters for the free room above a surface. */
const BAND = 0.1;
/** Bands kept per cell: 32 bits, from the base up to 3.2 meters. */
const BANDS = 32;
/** Floors within this much of the base are the ground: no box. */
const GROUND_TOLERANCE = 0.02;
/** Surfaces closer than this along a vertical line are one surface (a face and its twin). */
const SAME_SURFACE = 0.03;
/** Floors merge into one box when their heights differ less than this. */
const FLOOR_TOLERANCE = 0.01;
/** Tall columns (walls) merge in steps of this height, rounded up. */
const WALL_STEP = 0.5;
/**
 * A triangle this far from upright has a surface: its face, or its underside, which a model
 * with a flipped face would show instead.
 */
const MIN_LEVEL = 0.05;
/**
 * The slope of the walk's wedges over the risers, in radians: under the walk's steepest climb
 * (50 degrees), so the character controller walks up a flight of steps as up a ramp. Rapier's
 * autostep alone misses a step at a run, and the next riser of a flight whose treads are
 * narrower than the capsule (`terrace-walk.test.ts`).
 */
export const STAIR_SLOPE = (35 * Math.PI) / 180;

/**
 * Marks the bands and the tops of the cells a triangle passes through, by points spread over it
 * at most half a cell apart, so even a wall thinner than a cell marks every cell it crosses.
 */
function sampleTriangle(
  a: readonly [number, number, number],
  b: readonly [number, number, number],
  c: readonly [number, number, number],
  grid: Grid,
  bottom: number,
): void {
  const lowest = Math.min(a[1], b[1], c[1]);
  if (lowest - bottom >= BANDS * BAND) {
    // Above the bands (a roof): only the tops count, and the triangle's highest point is
    // close enough for them.
    raiseTops(a, b, c, grid);
    return;
  }
  const longest = Math.max(
    Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]),
    Math.hypot(c[0] - b[0], c[1] - b[1], c[2] - b[2]),
    Math.hypot(a[0] - c[0], a[1] - c[1], a[2] - c[2]),
  );
  const steps = Math.max(1, Math.ceil(longest / (grid.cell * 0.5)));
  for (let i = 0; i <= steps; i += 1) {
    for (let j = 0; j <= steps - i; j += 1) {
      const u = i / steps;
      const v = j / steps;
      const w = 1 - u - v;
      const x = a[0] * w + b[0] * u + c[0] * v;
      const y = a[1] * w + b[1] * u + c[1] * v;
      const z = a[2] * w + b[2] * u + c[2] * v;
      const index = grid.indexOf(x, z);
      if (index < 0) continue;
      if (y > (grid.tops[index] ?? -Infinity)) grid.tops[index] = y;
      const band = Math.floor((y - bottom) / BAND);
      if (band >= 0 && band < BANDS)
        grid.bands[index] = ((grid.bands[index] ?? 0) | (1 << band)) >>> 0;
    }
  }
}

/** Raises the tops of the cells under a triangle's ground bounds to its highest point. */
function raiseTops(
  a: readonly [number, number, number],
  b: readonly [number, number, number],
  c: readonly [number, number, number],
  grid: Grid,
): void {
  const highest = Math.max(a[1], b[1], c[1]);
  const first = Math.max(0, Math.floor((Math.min(a[0], b[0], c[0]) - grid.minX) / grid.cell));
  const last = Math.min(
    grid.columns - 1,
    Math.floor((Math.max(a[0], b[0], c[0]) - grid.minX) / grid.cell),
  );
  const top = Math.max(0, Math.floor((Math.min(a[2], b[2], c[2]) - grid.minZ) / grid.cell));
  const end = Math.min(
    grid.rows - 1,
    Math.floor((Math.max(a[2], b[2], c[2]) - grid.minZ) / grid.cell),
  );
  for (let row = top; row <= end; row += 1) {
    for (let column = first; column <= last; column += 1) {
      const index = row * grid.columns + column;
      if (highest > (grid.tops[index] ?? -Infinity)) grid.tops[index] = highest;
    }
  }
}

class Grid {
  readonly cell: number;
  readonly minX: number;
  readonly minZ: number;
  readonly columns: number;
  readonly rows: number;
  /** What occupies each cell, by band of `BAND` meters from the base: one bit per band. */
  readonly bands: Uint32Array;
  /** The highest point in each cell. */
  readonly tops: Float64Array;
  /** The heights of the surfaces facing up under each cell's center. */
  readonly surfaces: number[][];

  constructor(cell: number, minX: number, maxX: number, minZ: number, maxZ: number) {
    this.cell = cell;
    // One ring of ground cells around the model, so the ramps and the edges see open ground.
    this.minX = minX - cell;
    this.minZ = minZ - cell;
    this.columns = Math.max(1, Math.ceil((maxX - minX) / cell) + 2);
    this.rows = Math.max(1, Math.ceil((maxZ - minZ) / cell) + 2);
    const count = this.columns * this.rows;
    this.bands = new Uint32Array(count);
    this.tops = new Float64Array(count).fill(-Infinity);
    this.surfaces = Array.from({ length: count }, () => []);
  }

  indexOf(x: number, z: number): number {
    const column = Math.floor((x - this.minX) / this.cell);
    const row = Math.floor((z - this.minZ) / this.cell);
    if (column < 0 || row < 0 || column >= this.columns || row >= this.rows) return -1;
    return row * this.columns + column;
  }

  centerX(column: number): number {
    return this.minX + (column + 0.5) * this.cell;
  }

  centerZ(row: number): number {
    return this.minZ + (row + 0.5) * this.cell;
  }
}

/** Adds the height of a triangle at the centers of the cells it covers. */
function addSurface(
  a: readonly [number, number, number],
  b: readonly [number, number, number],
  c: readonly [number, number, number],
  grid: Grid,
): void {
  const denominator = (b[2] - c[2]) * (a[0] - c[0]) + (c[0] - b[0]) * (a[2] - c[2]);
  if (Math.abs(denominator) < 1e-12) return;
  const first = Math.max(0, Math.floor((Math.min(a[0], b[0], c[0]) - grid.minX) / grid.cell));
  const last = Math.min(
    grid.columns - 1,
    Math.floor((Math.max(a[0], b[0], c[0]) - grid.minX) / grid.cell),
  );
  const top = Math.max(0, Math.floor((Math.min(a[2], b[2], c[2]) - grid.minZ) / grid.cell));
  const bottom = Math.min(
    grid.rows - 1,
    Math.floor((Math.max(a[2], b[2], c[2]) - grid.minZ) / grid.cell),
  );
  for (let row = top; row <= bottom; row += 1) {
    const z = grid.centerZ(row);
    for (let column = first; column <= last; column += 1) {
      const x = grid.centerX(column);
      const u = ((b[2] - c[2]) * (x - c[0]) + (c[0] - b[0]) * (z - c[2])) / denominator;
      const v = ((c[2] - a[2]) * (x - c[0]) + (a[0] - c[0]) * (z - c[2])) / denominator;
      const w = 1 - u - v;
      if (u < -1e-9 || v < -1e-9 || w < -1e-9) continue;
      grid.surfaces[row * grid.columns + column]?.push(u * a[1] + v * b[1] + w * c[1]);
    }
  }
}

/** True when nothing occupies the bands from `low` to `high` meters above the base. */
function freeBetween(bands: number, low: number, high: number): boolean {
  const first = Math.max(0, Math.ceil(low / BAND));
  const last = Math.min(BANDS - 1, Math.floor(high / BAND));
  for (let band = first; band <= last; band += 1) {
    if ((bands & (1 << band)) !== 0) return false;
  }
  return true;
}

/**
 * The height each cell stands to, above the base: the lowest surface under the cell's center
 * with room above it, or the top of what fills the cell. 0 for open ground. Room above a
 * surface means no surface crosses the center's vertical line within `headroom` (so the inside
 * of a closed slab or plinth is no room), and nothing anywhere in the cell rises more than
 * `climb` over the surface within `headroom` (so a wall thinner than a cell still stands, while
 * the riser of the next step does not).
 */
function columnHeights(grid: Grid, rule: TerraceRule, bottom: number): Float64Array {
  const heights = new Float64Array(grid.columns * grid.rows);
  for (let index = 0; index < heights.length; index += 1) {
    const bands = grid.bands[index] ?? 0;
    const crossings = (grid.surfaces[index] ?? []).map((y) => y - bottom).sort((a, b) => a - b);
    let height = Math.max(0, (grid.tops[index] ?? -Infinity) - bottom);
    for (const candidate of [0, ...crossings]) {
      if (candidate < -GROUND_TOLERANCE) continue;
      const covered = crossings.some(
        (y) => y > candidate + SAME_SURFACE && y < candidate + rule.headroom,
      );
      if (covered) continue;
      if (freeBetween(bands, candidate + rule.climb, candidate + rule.headroom)) {
        height = Math.max(0, candidate);
        break;
      }
    }
    heights[index] = height;
  }
  return heights;
}

/**
 * True for the cells a walker cannot reach from the open ground around the model, climbing at
 * most `climb` from one cell to the next: walls, posts, pumps, and rooms closed by walls.
 */
function unreachable(grid: Grid, heights: Float64Array, climb: number): Uint8Array {
  const reached = new Uint8Array(heights.length);
  const queue: number[] = [];
  for (let row = 0; row < grid.rows; row += 1) {
    for (let column = 0; column < grid.columns; column += 1) {
      const edge =
        row === 0 || column === 0 || row === grid.rows - 1 || column === grid.columns - 1;
      const index = row * grid.columns + column;
      if (edge && (heights[index] ?? 0) <= climb) {
        reached[index] = 1;
        queue.push(index);
      }
    }
  }
  // The queue grows while it is walked: for-of visits the cells appended on the way.
  for (const index of queue) {
    const row = Math.floor(index / grid.columns);
    const column = index % grid.columns;
    const height = heights[index] ?? 0;
    const neighbors = [
      column > 0 ? index - 1 : -1,
      column < grid.columns - 1 ? index + 1 : -1,
      row > 0 ? index - grid.columns : -1,
      row < grid.rows - 1 ? index + grid.columns : -1,
    ];
    for (const next of neighbors) {
      if (next < 0 || reached[next] === 1) continue;
      if (Math.abs((heights[next] ?? 0) - height) > climb) continue;
      reached[next] = 1;
      queue.push(next);
    }
  }
  return reached.map((value) => 1 - value);
}

/** The height a merged box gets for a column: floors as they are, walls rounded up. */
function boxHeight(height: number, wall: boolean): number {
  if (!wall) return Math.round(height / FLOOR_TOLERANCE) * FLOOR_TOLERANCE;
  return Math.ceil(height / WALL_STEP) * WALL_STEP;
}

/**
 * Merges the cells into boxes of one height each, greedily: a run along a row, grown down the
 * rows while every cell under it matches.
 */
function mergeBoxes(
  grid: Grid,
  heights: Float64Array,
  walls: Uint8Array,
  rule: TerraceRule,
  bottom: number,
): TerraceBox[] {
  const keys = new Float64Array(heights.length);
  for (let index = 0; index < heights.length; index += 1) {
    const height = heights[index] ?? 0;
    const wall = walls[index] === 1;
    keys[index] =
      !wall && height <= GROUND_TOLERANCE ? 0 : boxHeight(height, wall) * (wall ? -1 : 1);
  }
  const used = new Uint8Array(heights.length);
  const boxes: TerraceBox[] = [];
  for (let row = 0; row < grid.rows; row += 1) {
    for (let column = 0; column < grid.columns; column += 1) {
      const start = row * grid.columns + column;
      const key = keys[start] ?? 0;
      if (key === 0 || used[start] === 1) continue;
      let width = 1;
      while (
        column + width < grid.columns &&
        used[start + width] !== 1 &&
        keys[start + width] === key
      ) {
        width += 1;
      }
      let depth = 1;
      grow: while (row + depth < grid.rows) {
        const base = (row + depth) * grid.columns + column;
        for (let offset = 0; offset < width; offset += 1) {
          if (used[base + offset] === 1 || keys[base + offset] !== key) break grow;
        }
        depth += 1;
      }
      for (let r = 0; r < depth; r += 1) {
        used.fill(1, (row + r) * grid.columns + column, (row + r) * grid.columns + column + width);
      }
      boxes.push({
        minX: grid.minX + column * rule.cell,
        maxX: grid.minX + (column + width) * rule.cell,
        minZ: grid.minZ + row * rule.cell,
        maxZ: grid.minZ + (row + depth) * rule.cell,
        bottom,
        top: bottom + Math.abs(key),
        wall: key < 0,
      });
    }
  }
  return boxes;
}

/** One edge of a low floor that gets a ramp: along X or Z, at a coordinate, facing out. */
interface RampSegment {
  readonly along: 'x' | 'z';
  readonly at: number;
  readonly out: 1 | -1;
  readonly from: number;
  readonly to: number;
  readonly bottom: number;
  readonly top: number;
  /** The height the wedge runs down to: the ground for a vehicle ramp, the next floor for a stair. */
  readonly low: number;
}

/**
 * Wedges from the open ground up to the edges of the low floor boxes: along each side of a box
 * whose cells just outside are all open ground, from the floor's edge out by `length`.
 */
function rampsOf(
  boxes: readonly TerraceBox[],
  grid: Grid,
  heights: Float64Array,
  walls: Uint8Array,
  ramp: NonNullable<TerraceRule['ramp']>,
): TerraceRamp[] {
  const open = (x: number, z: number): boolean => {
    const index = grid.indexOf(x, z);
    if (index < 0) return true;
    return walls[index] !== 1 && (heights[index] ?? 0) <= GROUND_TOLERANCE;
  };
  const half = grid.cell / 2;
  const segments: RampSegment[] = [];
  for (const box of boxes) {
    const rise = box.top - box.bottom;
    if (box.wall || rise <= GROUND_TOLERANCE || rise > ramp.maxHeight) continue;
    // Each side: the points along it just outside, and the way out.
    const sides = [
      { along: 'x', at: box.maxZ, out: 1 },
      { along: 'x', at: box.minZ, out: -1 },
      { along: 'z', at: box.maxX, out: 1 },
      { along: 'z', at: box.minX, out: -1 },
    ] as const;
    for (const side of sides) {
      const from = side.along === 'x' ? box.minX : box.minZ;
      const to = side.along === 'x' ? box.maxX : box.maxZ;
      let clear = true;
      for (let t = from + half; t < to && clear; t += grid.cell) {
        const outside = side.at + side.out * half;
        clear = side.along === 'x' ? open(t, outside) : open(outside, t);
      }
      if (clear)
        segments.push({ ...side, from, to, bottom: box.bottom, top: box.top, low: box.bottom });
    }
  }
  return joinSegments(segments).map((segment) => wedge(segment, segment.bottom, ramp.length));
}

/** Joins the segments of neighboring boxes along one edge, of the same heights, into one. */
function joinSegments(segments: RampSegment[]): RampSegment[] {
  segments.sort(
    (a, b) =>
      a.along.localeCompare(b.along) ||
      a.out - b.out ||
      a.at - b.at ||
      a.top - b.top ||
      a.low - b.low ||
      a.from - b.from,
  );
  const joined: RampSegment[] = [];
  for (const segment of segments) {
    const last = joined.at(-1);
    if (
      last?.along === segment.along &&
      last.out === segment.out &&
      Math.abs(last.at - segment.at) < 1e-6 &&
      Math.abs(last.top - segment.top) < 1e-6 &&
      Math.abs(last.low - segment.low) < 1e-6 &&
      segment.from <= last.to + 1e-6
    ) {
      joined[joined.length - 1] = { ...last, to: Math.max(last.to, segment.to) };
    } else {
      joined.push(segment);
    }
  }
  return joined;
}

/**
 * A wedge along a segment: from its edge, standing from the base to the floor's top, out by
 * `length` and down to `low`, the height of what lies in front of the edge.
 */
function wedge(segment: RampSegment, low: number, length: number): TerraceRamp {
  const far = segment.at + segment.out * length;
  const point = (t: number, across: number, y: number) =>
    segment.along === 'x' ? [t, y, across] : [across, y, t];
  const toe =
    low - segment.bottom > GROUND_TOLERANCE
      ? [...point(segment.from, far, segment.bottom), ...point(segment.to, far, segment.bottom)]
      : [];
  return {
    points: Float32Array.from([
      ...point(segment.from, segment.at, segment.bottom),
      ...point(segment.to, segment.at, segment.bottom),
      ...point(segment.from, segment.at, segment.top),
      ...point(segment.to, segment.at, segment.top),
      ...point(segment.from, far, low),
      ...point(segment.to, far, low),
      ...toe,
    ]),
  };
}

/**
 * Wedges for the walk over every riser a walker climbs: along each side of a floor box, over
 * each run of cells just outside that lie lower by more than the ground tolerance and at most
 * `climb` and are not walls, from the floor's edge down to that lower floor at `STAIR_SLOPE`.
 * A flight of steps becomes a ramp of wedges, a kerb or a slab's edge one wedge.
 */
function stairsOf(
  boxes: readonly TerraceBox[],
  grid: Grid,
  heights: Float64Array,
  walls: Uint8Array,
  climb: number,
): TerraceRamp[] {
  const half = grid.cell / 2;
  // The height of the floor at a ground point, above the base; undefined inside a wall.
  const floorAt = (x: number, z: number): number | undefined => {
    const index = grid.indexOf(x, z);
    if (index < 0) return 0;
    if (walls[index] === 1) return undefined;
    const height = heights[index] ?? 0;
    return height <= GROUND_TOLERANCE ? 0 : boxHeight(height, false);
  };
  const segments: RampSegment[] = [];
  for (const box of boxes) {
    const rise = box.top - box.bottom;
    if (box.wall || rise <= GROUND_TOLERANCE) continue;
    const sides = [
      { along: 'x', at: box.maxZ, out: 1 },
      { along: 'x', at: box.minZ, out: -1 },
      { along: 'z', at: box.maxX, out: 1 },
      { along: 'z', at: box.minX, out: -1 },
    ] as const;
    for (const side of sides) {
      const from = side.along === 'x' ? box.minX : box.minZ;
      const to = side.along === 'x' ? box.maxX : box.maxZ;
      const outside = side.at + side.out * half;
      for (let t = from; t < to - 1e-6; t += grid.cell) {
        const middle = t + half;
        const lower = side.along === 'x' ? floorAt(middle, outside) : floorAt(outside, middle);
        if (lower === undefined) continue;
        const drop = rise - lower;
        if (drop <= GROUND_TOLERANCE || drop > climb + 1e-6) continue;
        segments.push({
          ...side,
          from: t,
          to: Math.min(to, t + grid.cell),
          bottom: box.bottom,
          top: box.top,
          low: box.bottom + lower,
        });
      }
    }
  }
  return joinSegments(segments).map((segment) =>
    wedge(segment, segment.low, (segment.top - segment.low) / Math.tan(STAIR_SLOPE)),
  );
}

/**
 * The terraces of a model: the boxes it is walked on and into, the vehicle's ramps, and the
 * walk's wedges over the risers.
 */
export function measureTerraces(geometry: SolidGeometry, rule: TerraceRule): Terraces {
  const { positions, indices } = geometry;
  const { bottom, top } = heightRange(geometry);
  if (top <= bottom) return { boxes: [], ramps: [], stairs: [] };
  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (let at = 0; at + 2 < positions.length; at += 3) {
    const x = positions[at] ?? 0;
    const z = positions[at + 2] ?? 0;
    minX = Math.min(minX, x);
    maxX = Math.max(maxX, x);
    minZ = Math.min(minZ, z);
    maxZ = Math.max(maxZ, z);
  }
  const grid = new Grid(rule.cell, minX, maxX, minZ, maxZ);
  const vertexCount = Math.floor(positions.length / 3);
  const triangleCount = Math.floor((indices === undefined ? vertexCount : indices.length) / 3);
  const corner = (slot: number): [number, number, number] => {
    const vertex = indices === undefined ? slot : (indices[slot] ?? 0);
    return [
      positions[vertex * 3] ?? 0,
      positions[vertex * 3 + 1] ?? 0,
      positions[vertex * 3 + 2] ?? 0,
    ];
  };
  for (let triangle = 0; triangle < triangleCount; triangle += 1) {
    const a = corner(triangle * 3);
    const b = corner(triangle * 3 + 1);
    const c = corner(triangle * 3 + 2);
    sampleTriangle(a, b, c, grid, bottom);
    // The up component of the face's normal: walls have none, and no surface to stand on.
    const ux = b[0] - a[0];
    const uz = b[2] - a[2];
    const vx = c[0] - a[0];
    const vz = c[2] - a[2];
    const ny = uz * vx - ux * vz;
    const length = Math.hypot(
      (b[1] - a[1]) * (c[2] - a[2]) - (b[2] - a[2]) * (c[1] - a[1]),
      ny,
      (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]),
    );
    if (length > 0 && Math.abs(ny) / length >= MIN_LEVEL) addSurface(a, b, c, grid);
  }
  const heights = columnHeights(grid, rule, bottom);
  const walls = unreachable(grid, heights, rule.climb);
  // What the walker cannot reach stands as high as what fills it: a room closed by walls is
  // one solid block, as its walls are.
  for (let index = 0; index < heights.length; index += 1) {
    if (walls[index] === 1) {
      heights[index] = Math.max(heights[index] ?? 0, (grid.tops[index] ?? -Infinity) - bottom);
    }
  }
  const boxes = mergeBoxes(grid, heights, walls, rule, bottom);
  const ramps = rule.ramp === undefined ? [] : rampsOf(boxes, grid, heights, walls, rule.ramp);
  const stairs = stairsOf(boxes, grid, heights, walls, rule.climb);
  return { boxes, ramps, stairs };
}
