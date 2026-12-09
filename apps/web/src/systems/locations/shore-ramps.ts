import { LAKE_FRAME } from '@deeppull/game-data';

import type { LocationSlug } from '../../assets/manifest.ts';
import { frameToWorld, type FramePoint, type LocationFrame } from './location-data.ts';
import type { GroundAt } from './mesh-ground.ts';

/**
 * The ramps out of the water (presentation and physics only, off chain): at every fishing water
 * a real slope from under the water line up onto the bank, near where the player fishes, so a
 * player who went in walks or wades out again without a jump or a climb. A gravel and dirt
 * slipway on the natural banks of Village Pond, Forest Lake, and Bridge Creek; concrete boat
 * ramps along the City River quay wall; quarried rubble ramps with cut stone sides along the
 * ledges of Quarry Lake.
 *
 * A ramp is fixed data in its location's frame (`ShoreRampSpec`) and its shape comes from the
 * location's ground (`GroundAt`, the shipped ground as drawn and as it collides): a level landing
 * at the bank top's height, a walking slope at `grade` down to `TOE_DEPTH` under the water (deeper
 * than a swimmer stands up, `SWIM_LEAVE_DEPTH`), then a steeper toe down into the bed. A draped
 * ramp lies on a natural bank where the bank is higher than its slope (a gravel layer) and is
 * built up where it is lower, with earth flanks at the angle of repose; a filled ramp stands in
 * the water against a wall, with a wall of its own on that side and a sloped apron on its open
 * water side, so a swimmer meeting the ramp from the side wades up onto it instead of treading
 * water at a slab just under the surface. Behind a filled ramp's landing a level wedge reaches
 * back along the bank, closed on its water side by a kerb at 45 degrees, so a walker going
 * straight on up the ramp slides along the kerb onto the bank instead of stepping off into the
 * water; the landing and wedge stand level with the highest bank under them, so no lip catches the
 * walker there. No flank rises over the open water of the fishing grid (the core square): there it
 * drops into the bed. The drawn mesh and the collider are the same triangles (`locationRamps`).
 * `shore-ramps.test.ts` holds every ramp to the shipped grounds: walkable, reaching under the
 * swimmers, meeting the bank, inside the lake area, clear of the core water, the fishing spot, the
 * placements, the dressing, and the roads. Pure.
 */

/** How a ramp is built and what it looks like. */
export type RampStyle = 'gravel' | 'concrete' | 'rubble';

/** One ramp of a location, in its frame (`location-data.ts`). */
export interface ShoreRampSpec {
  /** Unique within the location; names the ramp in tests and reports. */
  readonly id: string;
  readonly style: RampStyle;
  /** The middle of the slope's top (where the landing ends and the way down starts). */
  readonly across: number;
  readonly toward: number;
  /** The way down in the frame, radians: `(sin turn, cos turn)` in `(across, toward)`. */
  readonly turn: number;
  /** Width of the walking surface, in meters. */
  readonly width: number;
  /** Length of the level landing behind the top, in meters. */
  readonly landing: number;
  /** A point of the bank top beside the ramp: its ground sets the landing's height. */
  readonly bank: FramePoint;
  /** The slope, in meters down per meter along (the tangent of its angle). */
  readonly grade: number;
  /** True on a natural bank: lies on the bank where the bank is higher than the slope. */
  readonly drape: boolean;
}

/** The walking slope ends this deep under the water, in meters: past where a swimmer stands. */
export const TOE_DEPTH = 1.2;
/** Under the walking slope the toe falls at this grade (about 34 degrees) into the bed. */
export const TOE_GRADE = 0.67;
/** A draped surface lies this far over the bank, in meters (a gravel layer, no flicker). */
export const DRAPE_LIFT = 0.04;
/** The landing stands this far over the bank top beside it, in meters (a slab's lip). */
export const LANDING_LIFT = 0.03;
/** Hidden edges go this far into the ground, in meters. */
export const BURY_METERS = 0.12;
/** A filled ramp's walls go this far under the bed, in meters. */
const WALL_FOOT_METERS = 0.3;
/** Stations along a ramp at most this far apart, in meters. */
const STATION_METERS = 0.4;
/** Columns across a ramp at most this far apart, in meters. */
const COLUMN_METERS = 0.45;
/** Sloped flanks (earth, a filled ramp's apron): their grade (35 degrees) and row spacing. */
const FLANK_GRADE = Math.tan((35 * Math.PI) / 180);
const FLANK_ROW_METERS = 0.3;
/** At most this many rows in a flank (a drop of about 2.5 m); a skirt then reaches the bed. */
const MAX_FLANK_ROWS = 12;
/** The bank side of a filled ramp is found this far outside its edges, in meters. */
const SIDE_PROBE_METERS = 1;
/** The toe stops once it is under the bed everywhere, or after this many meters. */
const MAX_TOE_METERS = 8;
/** A draped ramp's ends feather into the ground over this many meters. */
const FEATHER_METERS = 0.35;
/**
 * A draped ramp ends under the water once it stands at most this far over the bank (a gravel
 * edge, no step a swimmer would meet).
 */
const DRAPE_END_FILL = 0.25;
/**
 * A filled ramp runs along a wall, so straight on past its landing is open water. Behind the
 * landing a wedge of deck reaches back along the bank this many meters per meter of width (1: at
 * 45 degrees), its open edge closed by a kerb: walking straight on, the walker meets the kerb at
 * an angle and slides along it onto the bank instead of stepping off into the water.
 */
const WING_RUN = 1;
/** The kerb over the wedge's deck: higher than a step (`STEP_METERS`) and than a jump's clearance. */
export const KERB_HEIGHT = 0.55;
/** A filled ramp's footprint is read for the bank under it this far apart, in meters. */
const FOOTPRINT_METERS = 0.2;
/** The kerb's thickness, in meters. */
const KERB_THICKNESS = 0.3;
/** The kerb's faces are split this far apart, in meters, so its foot follows the bed. */
const KERB_SEGMENT_METERS = 0.4;

/** How each style's sides are built: earth at the angle of repose, or walls leaning out. */
export const RAMP_SIDES: Readonly<
  Record<RampStyle, { readonly kind: 'earth' | 'wall'; readonly batter: number }>
> = {
  gravel: { kind: 'earth', batter: 0 },
  // A poured slab's sides: plumb.
  concrete: { kind: 'wall', batter: 0 },
  // Dry laid quarry blocks lean back a little.
  rubble: { kind: 'wall', batter: 0.1 },
};

/** The ramps of each location. Chosen on the shipped grounds (`shore-ramps.test.ts`). */
export const SHORE_RAMPS: Readonly<Record<LocationSlug, readonly ShoreRampSpec[]>> = {
  'village-pond': [
    {
      id: 'pond-slipway',
      style: 'gravel',
      across: -8,
      toward: -24.7,
      turn: 0,
      width: 2.6,
      landing: 1.5,
      bank: [-8, -26.2],
      grade: 0.4,
      drape: true,
    },
  ],
  'forest-lake': [
    {
      id: 'forest-slipway-south',
      style: 'gravel',
      across: 6.3,
      toward: -20,
      turn: 0,
      width: 2.4,
      landing: 2.4,
      bank: [6.3, -20],
      grade: 0.75,
      drape: true,
    },
  ],
  'city-river': [
    {
      id: 'river-ramp-dock',
      style: 'concrete',
      across: -30,
      toward: -17.53,
      turn: -Math.PI / 2,
      width: 3,
      landing: 1.2,
      bank: [-30, -20.5],
      grade: 0.27,
      drape: false,
    },
    {
      id: 'river-ramp-crane',
      style: 'concrete',
      across: 23.5,
      toward: -17.53,
      turn: Math.PI / 2,
      width: 3,
      landing: 1.2,
      bank: [23.5, -20.5],
      grade: 0.27,
      drape: false,
    },
    {
      id: 'river-ramp-west',
      style: 'concrete',
      across: -65.5,
      toward: -17.53,
      turn: Math.PI / 2,
      width: 3,
      landing: 1.2,
      bank: [-65.5, -20.5],
      grade: 0.27,
      drape: false,
    },
    {
      id: 'river-ramp-east',
      style: 'concrete',
      across: 65.5,
      toward: -17.53,
      turn: -Math.PI / 2,
      width: 3,
      landing: 1.2,
      bank: [65.5, -20.5],
      grade: 0.27,
      drape: false,
    },
  ],
  'quarry-lake': [
    {
      id: 'quarry-ramp-south',
      style: 'rubble',
      across: -2.3,
      toward: -19.55,
      turn: -Math.PI / 2,
      width: 2.1,
      landing: 1.2,
      bank: [-1.5, -21.5],
      grade: 0.45,
      drape: false,
    },
    {
      id: 'quarry-ramp-west',
      style: 'rubble',
      across: -21.9,
      toward: -7.8,
      turn: 0,
      width: 3,
      landing: 1.2,
      bank: [-24, -8],
      grade: 0.36,
      drape: false,
    },
    {
      id: 'quarry-ramp-north',
      style: 'rubble',
      across: -11.8,
      toward: 21.65,
      turn: Math.PI / 2,
      width: 3,
      landing: 1.2,
      bank: [-12, 23.5],
      grade: 0.36,
      drape: false,
    },
    {
      id: 'quarry-ramp-east',
      style: 'rubble',
      across: 22.15,
      toward: 10.8,
      turn: Math.PI,
      width: 3,
      landing: 1.2,
      bank: [24.3, 11.2],
      grade: 0.36,
      drape: false,
    },
  ],
  'bridge-creek': [
    {
      id: 'creek-slipway',
      style: 'gravel',
      across: -32.1,
      toward: -3.1,
      turn: 0.838,
      width: 2.6,
      landing: 1.5,
      bank: [-33.2, -4.1],
      grade: 0.5,
      drape: true,
    },
  ],
};

/** Triangles with smooth normals, in world coordinates. */
export interface RampArrays {
  readonly positions: Float32Array;
  readonly normals: Float32Array;
  readonly indices: Uint32Array;
}

/** A ramp as built: its walking surface, its sides and ends, and how it runs. */
export interface BuiltRamp {
  readonly spec: ShoreRampSpec;
  /** The walking surface (the landing, the slope, the toe). */
  readonly top: RampArrays;
  /** The flanks and the end caps. */
  readonly sides: RampArrays;
  /** The landing's height, in meters. */
  readonly topHeight: number;
  /** Where the walking slope reaches `TOE_DEPTH` under the water, meters from the top. */
  readonly toeMeters: number;
  /** The middle line of the walking surface, top to toe end: frame point and height. */
  readonly spine: readonly {
    readonly across: number;
    readonly toward: number;
    readonly y: number;
  }[];
  /**
   * A filled ramp's wedge behind the landing with its kerb, as the three frame corners of its
   * outline: the kerb's open end, the landing's back corner by the bank, the wedge's point.
   * Empty on a draped one.
   */
  readonly wing: readonly FramePoint[];
}

/** Grows a list of triangles with their vertices. */
class TriangleList {
  readonly positions: number[] = [];
  readonly indices: number[] = [];

  vertex(x: number, y: number, z: number): number {
    this.positions.push(x, y, z);
    return this.positions.length / 3 - 1;
  }

  /** A triangle turned so its face points along `toward` (x, y, z). */
  triangle(a: number, b: number, c: number, toward: readonly [number, number, number]): void {
    const p = this.positions;
    const ax = p[a * 3] ?? 0;
    const ay = p[a * 3 + 1] ?? 0;
    const az = p[a * 3 + 2] ?? 0;
    const ux = (p[b * 3] ?? 0) - ax;
    const uy = (p[b * 3 + 1] ?? 0) - ay;
    const uz = (p[b * 3 + 2] ?? 0) - az;
    const vx = (p[c * 3] ?? 0) - ax;
    const vy = (p[c * 3 + 1] ?? 0) - ay;
    const vz = (p[c * 3 + 2] ?? 0) - az;
    const nx = uy * vz - uz * vy;
    const ny = uz * vx - ux * vz;
    const nz = ux * vy - uy * vx;
    if (Math.hypot(nx, ny, nz) < 1e-10) return;
    if (nx * toward[0] + ny * toward[1] + nz * toward[2] >= 0) this.indices.push(a, b, c);
    else this.indices.push(a, c, b);
  }

  /** A quad a, b, c, d (in order around it) facing along `toward`. */
  quad(a: number, b: number, c: number, d: number, toward: readonly [number, number, number]) {
    this.triangle(a, b, c, toward);
    this.triangle(a, c, d, toward);
  }

  arrays(): RampArrays {
    const positions = Float32Array.from(this.positions);
    const indices = Uint32Array.from(this.indices);
    return { positions, normals: smoothNormals(positions, indices), indices };
  }
}

/** Area weighted vertex normals. */
export function smoothNormals(positions: Float32Array, indices: Uint32Array): Float32Array {
  const normals = new Float32Array(positions.length);
  for (let at = 0; at + 2 < indices.length; at += 3) {
    const a = (indices[at] ?? 0) * 3;
    const b = (indices[at + 1] ?? 0) * 3;
    const c = (indices[at + 2] ?? 0) * 3;
    const ux = (positions[b] ?? 0) - (positions[a] ?? 0);
    const uy = (positions[b + 1] ?? 0) - (positions[a + 1] ?? 0);
    const uz = (positions[b + 2] ?? 0) - (positions[a + 2] ?? 0);
    const vx = (positions[c] ?? 0) - (positions[a] ?? 0);
    const vy = (positions[c + 1] ?? 0) - (positions[a + 1] ?? 0);
    const vz = (positions[c + 2] ?? 0) - (positions[a + 2] ?? 0);
    const nx = uy * vz - uz * vy;
    const ny = uz * vx - ux * vz;
    const nz = ux * vy - uy * vx;
    for (const corner of [a, b, c]) {
      normals[corner] = (normals[corner] ?? 0) + nx;
      normals[corner + 1] = (normals[corner + 1] ?? 0) + ny;
      normals[corner + 2] = (normals[corner + 2] ?? 0) + nz;
    }
  }
  for (let at = 0; at + 2 < normals.length; at += 3) {
    const length = Math.hypot(normals[at] ?? 0, normals[at + 1] ?? 0, normals[at + 2] ?? 0);
    if (length < 1e-12) {
      normals[at + 1] = 1;
      continue;
    }
    normals[at] = (normals[at] ?? 0) / length;
    normals[at + 1] = (normals[at + 1] ?? 0) / length;
    normals[at + 2] = (normals[at + 2] ?? 0) / length;
  }
  return normals;
}

/** The designed height of a ramp `along` meters past its top (negative on the landing). */
export function designHeight(
  spec: Pick<ShoreRampSpec, 'grade'>,
  top: number,
  level: number,
  along: number,
): number {
  if (along <= 0) return top;
  const toeY = level - TOE_DEPTH;
  const toe = Math.max(0, (top - toeY) / spec.grade);
  if (along <= toe) return top - spec.grade * along;
  return Math.min(top, toeY) - TOE_GRADE * (along - toe);
}

/** Increasing stations from `from` to `to`, at most `STATION_METERS` apart, through `through`. */
function stations(from: number, to: number, through: readonly number[]): number[] {
  const marks = [from, ...through.filter((mark) => mark > from && mark < to), to];
  const out: number[] = [];
  for (let index = 1; index < marks.length; index += 1) {
    const a = marks[index - 1] ?? 0;
    const b = marks[index] ?? 0;
    const steps = Math.max(1, Math.ceil((b - a) / STATION_METERS - 1e-9));
    for (let step = 0; step < steps; step += 1) out.push(a + ((b - a) * step) / steps);
  }
  out.push(to);
  return out;
}

/** World up. */
const UP = [0, 1, 0] as const;

/**
 * Builds a ramp on a location's ground. `ground` is the location's ground in world coordinates
 * (undefined where none lies, which counts as deep under the bed). Undefined for a bank point
 * with no ground under it: a ramp is never built in the air (`shore-ramps.test.ts` holds every
 * shipped ramp to its bank).
 */
export function buildShoreRamp(
  spec: ShoreRampSpec,
  frame: LocationFrame,
  level: number,
  ground: GroundAt,
): BuiltRamp | undefined {
  const bankAt = frameToWorld(frame, spec.bank[0], spec.bank[1]);
  const bank = ground(bankAt.x, bankAt.z);
  if (bank === undefined) return undefined;
  const dirA = Math.sin(spec.turn);
  const dirT = Math.cos(spec.turn);
  // Right of the way down, in the frame.
  const rightA = dirT;
  const rightT = -dirA;
  const frameAt = (along: number, side: number) => ({
    across: spec.across + dirA * along + rightA * side,
    toward: spec.toward + dirT * along + rightT * side,
  });
  const worldAt = (along: number, side: number) => {
    const { across, toward } = frameAt(along, side);
    return frameToWorld(frame, across, toward);
  };
  const deep = level - 30;
  const groundAt = (along: number, side: number) => {
    const at = worldAt(along, side);
    return ground(at.x, at.z) ?? deep;
  };
  const half = spec.width / 2;
  // A filled ramp's landing and wedge stand level with the highest bank under them (a quarry
  // ledge reaching in), so no lip rises out of the deck to catch a walker against the kerb. The
  // box behind the landing holds the wedge; its open half lies over the water.
  let covered = bank;
  if (!spec.drape) {
    const from = -spec.landing - spec.width * WING_RUN;
    for (let along = from; along <= 1e-9; along += FOOTPRINT_METERS) {
      for (let side = -half; side <= half + 1e-9; side += FOOTPRINT_METERS) {
        covered = Math.max(covered, groundAt(along, side));
      }
    }
  }
  const top = covered + (spec.drape ? DRAPE_LIFT : LANDING_LIFT);
  const columnCount = Math.max(1, Math.ceil(spec.width / COLUMN_METERS));
  const columns = Array.from(
    { length: columnCount + 1 },
    (_, j) => -half + (spec.width * j) / columnCount,
  );
  const toeY = level - TOE_DEPTH;
  const toe = Math.max(0, (top - toeY) / spec.grade);

  // A filled ramp's toe runs on until it is under the bed across the whole width. A draped one
  // ends once it no longer builds the bank up by more than a gravel edge, where the bank under
  // it lies deeper than `TOE_DEPTH` (the natural bank goes on below) or where the bed of a
  // shallow stream rises again past its deepest line.
  let end = toe;
  for (let along = STATION_METERS; along <= toe + MAX_TOE_METERS; along += 0.25) {
    end = along;
    const y = designHeight(spec, top, level, along);
    const grounds = columns.map((side) => groundAt(along, side));
    if (!spec.drape) {
      if (grounds.every((under) => y < under - BURY_METERS * 2)) break;
      continue;
    }
    const center = groundAt(along, 0);
    const deep = center <= toeY - 0.05;
    const rising = center < level && groundAt(along + 0.5, 0) > center + 0.02;
    if ((deep || rising) && grounds.every((under) => y - under <= DRAPE_END_FILL)) break;
  }
  if (!spec.drape) end = Math.max(end, toe);
  const back = -spec.landing;
  const alongs = stations(back, end, [0, toe]);
  if (spec.drape) {
    alongs.unshift(back - FEATHER_METERS);
    alongs.push(end + FEATHER_METERS * 2);
  }

  /** The surface height at a station and column. */
  const surface = (index: number, side: number): number => {
    const along = alongs[index] ?? 0;
    const under = groundAt(along, side);
    if (spec.drape && (index === 0 || index === alongs.length - 1)) return under - BURY_METERS;
    const design = designHeight(spec, top, level, along);
    return spec.drape ? Math.max(design, under + DRAPE_LIFT) : design;
  };

  const topList = new TriangleList();
  const grid: number[][] = alongs.map((along, index) =>
    columns.map((side) => {
      const at = worldAt(along, side);
      return topList.vertex(at.x, surface(index, side), at.z);
    }),
  );
  for (let i = 1; i < grid.length; i += 1) {
    const a = grid[i - 1] ?? [];
    const b = grid[i] ?? [];
    for (let j = 1; j < columns.length; j += 1) {
      topList.quad(a[j - 1] ?? 0, b[j - 1] ?? 0, b[j] ?? 0, a[j] ?? 0, UP);
    }
  }

  const sideList = new TriangleList();
  const sides = RAMP_SIDES[spec.style];
  // A filled ramp's wall stands on the side of the bank (the higher ground beside it); the
  // other side, open water, gets the sloped apron.
  const besideMean = (sign: number) => {
    let sum = 0;
    for (const along of alongs) sum += groundAt(along, sign * (half + SIDE_PROBE_METERS));
    return sum / Math.max(1, alongs.length);
  };
  const bankSign = besideMean(1) >= besideMean(-1) ? 1 : -1;
  const core = LAKE_FRAME.coreHalf;
  // The rows of the apron on a filled ramp's open side, to close its end under the wedge.
  let apronRows: number[][] = [];
  // Each flank: its rows of vertices along the ramp, from the edge outward and down.
  for (const sign of [-1, 1] as const) {
    const edge = sign * half;
    const outward = (index: number): readonly [number, number, number] => {
      const along = alongs[index] ?? 0;
      const a = worldAt(along, edge);
      const b = worldAt(along, edge + sign);
      return [b.x - a.x, 0, b.z - a.z];
    };
    const rows: number[][] = [];
    if (sides.kind === 'earth' || sign !== bankSign) {
      /** A flank vertex's height: down at the grade to the bed, and never over the core water. */
      const flankY = (index: number, offset: number): number => {
        const along = alongs[index] ?? 0;
        const edgeY = surface(index, edge);
        const floor = Math.min(groundAt(along, edge + sign * offset) - BURY_METERS, edgeY);
        const y = Math.max(edgeY - offset * FLANK_GRADE, floor);
        const { across, toward } = frameAt(along, edge + sign * offset);
        const overCore = Math.abs(across) < core + 0.05 && Math.abs(toward) < core + 0.05;
        return overCore && y > toeY - 0.02 ? floor : y;
      };
      let offset = 0;
      for (let row = 0; row <= MAX_FLANK_ROWS; row += 1) {
        offset = row * FLANK_ROW_METERS;
        const at = offset;
        rows.push(
          alongs.map((along, index) => {
            const point = worldAt(along, edge + sign * at);
            const y = row === 0 ? surface(index, edge) : flankY(index, at);
            return sideList.vertex(point.x, y, point.z);
          }),
        );
        // Every station is down in the ground: the flank is done.
        const done = alongs.every((along, index) => {
          const floor = groundAt(along, edge + sign * at) - BURY_METERS;
          return row > 0 && flankY(index, at) <= Math.min(floor, surface(index, edge)) + 1e-6;
        });
        if (done) break;
        // Out of rows over deep water: a skirt drops from the last row into the bed.
        if (row === MAX_FLANK_ROWS) {
          const skirt = offset + 0.05;
          rows.push(
            alongs.map((along, index) => {
              const point = worldAt(along, edge + sign * skirt);
              const floor = groundAt(along, edge + sign * skirt) - BURY_METERS;
              return sideList.vertex(point.x, Math.min(floor, flankY(index, offset)), point.z);
            }),
          );
        }
      }
    } else {
      rows.push(
        alongs.map((along, index) => {
          const at = worldAt(along, edge);
          return sideList.vertex(at.x, surface(index, edge), at.z);
        }),
      );
      rows.push(
        alongs.map((along, index) => {
          const edgeY = surface(index, edge);
          const foot = Math.min(
            groundAt(along, edge + sign * 0.3) - WALL_FOOT_METERS,
            edgeY - 0.05,
          );
          const lean = (edgeY - foot) * sides.batter;
          const at = worldAt(along, edge + sign * lean);
          return sideList.vertex(at.x, foot, at.z);
        }),
      );
    }
    if (!spec.drape && sign !== bankSign) apronRows = rows;
    for (let row = 1; row < rows.length; row += 1) {
      const inner = rows[row - 1] ?? [];
      const outer = rows[row] ?? [];
      for (let index = 1; index < alongs.length; index += 1) {
        const out = outward(index);
        sideList.quad(
          inner[index - 1] ?? 0,
          inner[index] ?? 0,
          outer[index] ?? 0,
          outer[index - 1] ?? 0,
          [out[0], 0.6, out[2]],
        );
      }
    }
  }

  const wing: FramePoint[] = [];

  /**
   * The wedge behind a filled ramp's landing: a level deck from the landing's back edge to a
   * point `WING_RUN` widths back along the bank, a wall under its bank edge, and the kerb on its
   * open edge, whose outer face goes down under the bed.
   */
  function buildWing(): void {
    const run = spec.width * WING_RUN;
    const open = -bankSign * half;
    const bankEdge = bankSign * half;
    const slant = Math.hypot(run, spec.width);
    // Local (along, side) corners: the kerb's inner face from the landing's open back corner to
    // the wedge's point, its outer face `KERB_THICKNESS` further out. Its inner face starts in a
    // sharp corner at the landing's edge, so a walker along that edge meets it at the slant too.
    const innerFrom = { along: back, side: open };
    const innerTo = { along: back - run, side: bankEdge };
    const outerFrom = { along: back, side: open - (bankSign * KERB_THICKNESS * slant) / run };
    const outerTo = { along: back - run - (KERB_THICKNESS * slant) / spec.width, side: bankEdge };
    wing.push(
      ...[outerFrom, { along: back, side: bankEdge }, outerTo].map((corner) => {
        const { across, toward } = frameAt(corner.along, corner.side);
        return [across, toward] as const;
      }),
    );
    const vector = (from: { along: number; side: number }, to: { along: number; side: number }) => {
      const p = worldAt(from.along, from.side);
      const q = worldAt(to.along, to.side);
      return [q.x - p.x, 0, q.z - p.z] as const;
    };
    const lerp = (
      from: { along: number; side: number },
      to: { along: number; side: number },
      share: number,
    ) => ({
      along: from.along + (to.along - from.along) * share,
      side: from.side + (to.side - from.side) * share,
    });
    const vertexOf = (list: TriangleList, at: { along: number; side: number }, y: number) => {
      const point = worldAt(at.along, at.side);
      return list.vertex(point.x, y, point.z);
    };

    // The deck: a fan from the wedge's point over the landing's back edge.
    const apex = vertexOf(topList, innerTo, top);
    const backEdge = columns.map((side) => vertexOf(topList, { along: back, side }, top));
    for (let j = 1; j < backEdge.length; j += 1) {
      topList.triangle(apex, backEdge[j - 1] ?? 0, backEdge[j] ?? 0, UP);
    }

    const kerbTop = top + KERB_HEIGHT;
    // The kerb's normal into the deck, in local axes: (width, bankSign * run) over the slant.
    const inward = vector(innerFrom, {
      along: back + spec.width / slant,
      side: open + (bankSign * run) / slant,
    });
    const intoDeck = inward;
    const outOfDeck = [-inward[0], 0, -inward[2]] as const;
    const segments = Math.max(1, Math.ceil(slant / KERB_SEGMENT_METERS));
    const outerTops: number[] = [];
    const outerFeet: number[] = [];
    const innerTops: number[] = [];
    const innerFeet: number[] = [];
    // Just outside the kerb, where the bed under its foot is read.
    const outside = {
      along: -(spec.width / slant) * 0.3,
      side: (-bankSign * run * 0.3) / slant,
    };
    for (let step = 0; step <= segments; step += 1) {
      const share = step / segments;
      const outer = lerp(outerFrom, outerTo, share);
      const inner = lerp(innerFrom, innerTo, share);
      const bed = groundAt(outer.along + outside.along, outer.side + outside.side);
      outerTops.push(vertexOf(sideList, outer, kerbTop));
      outerFeet.push(vertexOf(sideList, outer, Math.min(bed - WALL_FOOT_METERS, top - 0.05)));
      innerTops.push(vertexOf(sideList, inner, kerbTop));
      innerFeet.push(vertexOf(sideList, inner, top - 0.05));
    }
    for (let step = 1; step <= segments; step += 1) {
      const [a, b] = [step - 1, step];
      sideList.quad(outerTops[a] ?? 0, outerTops[b] ?? 0, innerTops[b] ?? 0, innerTops[a] ?? 0, UP);
      sideList.quad(
        outerTops[a] ?? 0,
        outerTops[b] ?? 0,
        outerFeet[b] ?? 0,
        outerFeet[a] ?? 0,
        outOfDeck,
      );
      sideList.quad(
        innerTops[a] ?? 0,
        innerTops[b] ?? 0,
        innerFeet[b] ?? 0,
        innerFeet[a] ?? 0,
        intoDeck,
      );
    }
    // The kerb's ends: on the landing's back edge, and against the bank.
    const landingSide = vector({ along: back, side: 0 }, { along: back + 1, side: 0 });
    sideList.quad(
      outerTops[0] ?? 0,
      innerTops[0] ?? 0,
      innerFeet[0] ?? 0,
      outerFeet[0] ?? 0,
      landingSide,
    );
    const bankward = vector({ along: back, side: 0 }, { along: back, side: bankSign });
    sideList.quad(
      outerTops[segments] ?? 0,
      innerTops[segments] ?? 0,
      innerFeet[segments] ?? 0,
      outerFeet[segments] ?? 0,
      bankward,
    );

    // The wall under the deck's bank edge, down under the ground beside it.
    const wallSteps = Math.max(1, Math.ceil(run / STATION_METERS));
    const wallTops: number[] = [];
    const wallFeet: number[] = [];
    for (let step = 0; step <= wallSteps; step += 1) {
      const along = back - (run * step) / wallSteps;
      const foot = Math.min(
        groundAt(along, bankEdge + bankSign * 0.3) - WALL_FOOT_METERS,
        top - 0.05,
      );
      wallTops.push(vertexOf(sideList, { along, side: bankEdge }, top));
      wallFeet.push(vertexOf(sideList, { along, side: bankEdge }, foot));
    }
    for (let step = 1; step <= wallSteps; step += 1) {
      sideList.quad(
        wallTops[step - 1] ?? 0,
        wallTops[step] ?? 0,
        wallFeet[step] ?? 0,
        wallFeet[step - 1] ?? 0,
        bankward,
      );
    }

    // The apron's end on the open side: closed down to its foot, facing back.
    const apronEnd = apronRows.map((row) => row[0] ?? 0);
    if (apronEnd.length > 1) {
      const lowest = Math.min(
        ...apronEnd.map((vertex) => sideList.positions[vertex * 3 + 1] ?? top),
      );
      const corner = vertexOf(sideList, innerFrom, lowest);
      const backward = vector({ along: back, side: 0 }, { along: back - 1, side: 0 });
      for (let row = 1; row < apronEnd.length; row += 1) {
        sideList.triangle(corner, apronEnd[row - 1] ?? 0, apronEnd[row] ?? 0, backward);
      }
    }
  }

  // The toe end of a filled ramp: a wall from its surface down under the bed (under the bed
  // already unless the bed falls away). Its back end is the wedge.
  if (!spec.drape) {
    const index = alongs.length - 1;
    const along = alongs[index] ?? 0;
    const a = worldAt(along, 0);
    const b = worldAt(along + 1, 0);
    const toward = [b.x - a.x, 0, b.z - a.z] as const;
    const tops = columns.map((side) => {
      const at = worldAt(along, side);
      return sideList.vertex(at.x, surface(index, side), at.z);
    });
    const feet = columns.map((side) => {
      const at = worldAt(along, side);
      const foot = Math.min(
        groundAt(along + 0.3, side) - WALL_FOOT_METERS,
        surface(index, side) - 0.05,
      );
      return sideList.vertex(at.x, foot, at.z);
    });
    for (let j = 1; j < columns.length; j += 1) {
      sideList.quad(tops[j - 1] ?? 0, tops[j] ?? 0, feet[j] ?? 0, feet[j - 1] ?? 0, toward);
    }
    buildWing();
  }

  const spine = alongs.map((along, index) => ({ ...frameAt(along, 0), y: surface(index, 0) }));
  return {
    spec,
    top: topList.arrays(),
    sides: sideList.arrays(),
    topHeight: top,
    toeMeters: toe,
    spine,
    wing,
  };
}

/** Several triangle sets as one: the positions in order, the indices shifted. */
export function mergeArrays(parts: readonly RampArrays[]): RampArrays {
  const count = parts.reduce((sum, part) => sum + part.positions.length, 0);
  const indexCount = parts.reduce((sum, part) => sum + part.indices.length, 0);
  const positions = new Float32Array(count);
  const normals = new Float32Array(count);
  const indices = new Uint32Array(indexCount);
  let vertexAt = 0;
  let indexAt = 0;
  for (const part of parts) {
    positions.set(part.positions, vertexAt);
    normals.set(part.normals, vertexAt);
    const base = vertexAt / 3;
    for (let index = 0; index < part.indices.length; index += 1) {
      indices[indexAt + index] = (part.indices[index] ?? 0) + base;
    }
    vertexAt += part.positions.length;
    indexAt += part.indices.length;
  }
  return { positions, normals, indices };
}

/** The ramps of a location built on its ground, with what is drawn and what collides. */
export interface LocationRamps {
  readonly ramps: readonly BuiltRamp[];
  /** Every walking surface of the location, by style. */
  readonly tops: ReadonlyMap<RampStyle, RampArrays>;
  /** Every side and end, by style. */
  readonly sides: ReadonlyMap<RampStyle, RampArrays>;
  /** The collider: exactly the triangles drawn, tops then sides of each style. */
  readonly collider: { readonly vertices: Float32Array; readonly indices: Uint32Array } | undefined;
}

/** Builds the ramps of a location on its ground (`SHORE_RAMPS`). */
export function locationRamps(
  slug: LocationSlug,
  frame: LocationFrame,
  level: number,
  ground: GroundAt,
): LocationRamps {
  const ramps = SHORE_RAMPS[slug].flatMap((spec) => {
    const ramp = buildShoreRamp(spec, frame, level, ground);
    return ramp === undefined ? [] : [ramp];
  });
  const tops = new Map<RampStyle, RampArrays>();
  const sides = new Map<RampStyle, RampArrays>();
  const styles = [...new Set(ramps.map((ramp) => ramp.spec.style))];
  for (const style of styles) {
    const own = ramps.filter((ramp) => ramp.spec.style === style);
    tops.set(style, mergeArrays(own.map((ramp) => ramp.top)));
    sides.set(style, mergeArrays(own.map((ramp) => ramp.sides)));
  }
  const drawn = styles.flatMap((style) => {
    const parts: RampArrays[] = [];
    const top = tops.get(style);
    const side = sides.get(style);
    if (top !== undefined) parts.push(top);
    if (side !== undefined) parts.push(side);
    return parts;
  });
  const merged = drawn.length === 0 ? undefined : mergeArrays(drawn);
  return {
    ramps,
    tops,
    sides,
    collider:
      merged === undefined ? undefined : { vertices: merged.positions, indices: merged.indices },
  };
}
