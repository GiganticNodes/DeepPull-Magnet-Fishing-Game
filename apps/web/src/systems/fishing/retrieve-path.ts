import type { Point3 } from './line-path.ts';

/**
 * The way the magnet comes in at the end of a pull (presentation only, never game state): from
 * where it was dragged along the bed, under the water toward the bank, up through the surface
 * just off the bank's edge, then up the quay wall or over the sloping bank to its top, where the
 * angler lifts it to the hand. Pure math on preallocated arrays: planned and followed without
 * allocating. The rig follows it in the stages that bring the magnet back (`surface`, `slack`,
 * `giveUp`, `blast`); the item shown at the surface does not change it.
 */

/** The bank along the line of the cast, as the ground under the rope knows it (`CastGround`). */
export interface BankLine {
  /** Meters from the stance to the bank's edge, Infinity when the line meets no water. */
  readonly edgeAlong: number;
  /** The bank's height at its edge. */
  readonly edgeTop: number;
  readonly water: number;
  /** The floor `along` meters out. */
  floorAlong(along: number): number;
  /** The world point `along` meters out at height `y`, into `out`. */
  pointAlong(along: number, y: number, out: Point3): Point3;
  /** Meters out along the line of `(x, z)`. */
  alongOf(x: number, z: number): number;
}

/** How far off the edge the magnet comes up and climbs, meters: it hangs just clear of the wall. */
export const WALL_CLEAR = 0.14;
/** Where it heads under the water before it rises, meters out from the edge, and how deep. */
export const APPROACH_OUT = 0.5;
export const APPROACH_DEPTH = 0.35;
/** A bank higher than this over the water is climbed as a wall; a lower one is dragged up. */
export const WALL_HEIGHT = 0.35;
/** Where the magnet ends on a low bank, meters in from the waterline. */
export const BANK_IN = 0.3;

const MAX_POINTS = 6;

/** The planned way in, and where along it the magnet is. */
export class RetrievePath {
  private readonly points = new Float32Array(MAX_POINTS * 3);
  private readonly lengths = new Float32Array(MAX_POINTS);
  private count = 0;
  private total = 0;
  /** The water's height, to tell when the magnet is out of it. */
  private water = 0;

  /** The number of points of the way. */
  get size(): number {
    return this.count;
  }

  /** The length of the way, meters. */
  get length(): number {
    return this.total;
  }

  private add(x: number, y: number, z: number): void {
    if (this.count >= MAX_POINTS) return;
    const at = this.count * 3;
    this.points[at] = x;
    this.points[at + 1] = y;
    this.points[at + 2] = z;
    if (this.count > 0) {
      const step = Math.hypot(
        x - (this.points[at - 3] ?? 0),
        y - (this.points[at - 2] ?? 0),
        z - (this.points[at - 1] ?? 0),
      );
      this.total += step;
    }
    this.lengths[this.count] = this.total;
    this.count += 1;
  }

  /**
   * Plans the way in from `from` (the magnet's eye under the water) over `bank`, with the eye
   * `eye` meters over the magnet's body (it rests on the bed by its body). `scratch` is written.
   */
  plan(from: Point3, bank: BankLine, eye: number, scratch: Point3): void {
    this.count = 0;
    this.total = 0;
    this.water = bank.water;
    this.add(from.x, from.y, from.z);
    const edge = bank.edgeAlong;
    if (!Number.isFinite(edge)) {
      // No bank on the line: straight up to the surface where it is.
      this.add(from.x, bank.water + 0.06, from.z);
      return;
    }
    const along = bank.alongOf(from.x, from.z);
    // Under the water toward the bank, kept off the bed, unless it is already that close.
    const approach = edge + APPROACH_OUT;
    if (along > approach + 0.05) {
      const y = Math.min(
        bank.water - 0.1,
        Math.max(bank.water - APPROACH_DEPTH, bank.floorAlong(approach) + eye),
      );
      bank.pointAlong(approach, y, scratch);
      this.add(scratch.x, scratch.y, scratch.z);
    }
    // Up through the surface just off the edge.
    bank.pointAlong(Math.min(along, edge + WALL_CLEAR), bank.water + 0.06, scratch);
    this.add(scratch.x, scratch.y, scratch.z);
    if (bank.edgeTop - bank.water > WALL_HEIGHT) {
      // Up the wall to its top, then just over the edge.
      bank.pointAlong(edge + WALL_CLEAR * 0.8, bank.edgeTop + 0.1 + eye, scratch);
      this.add(scratch.x, scratch.y, scratch.z);
      bank.pointAlong(edge - 0.05, bank.edgeTop + 0.16 + eye, scratch);
      this.add(scratch.x, scratch.y, scratch.z);
    } else {
      // Dragged up the low bank out of the water.
      const inward = edge - BANK_IN;
      bank.pointAlong(inward, bank.floorAlong(inward) + eye, scratch);
      this.add(scratch.x, scratch.y, scratch.z);
    }
  }

  /** The point at `share` (0 to 1) of the way by its length, into `out`. */
  at(out: Point3, share: number): Point3 {
    if (this.count === 0) return out;
    const goal = Math.min(1, Math.max(0, Number.isFinite(share) ? share : 0)) * this.total;
    let index = 1;
    while (index < this.count - 1 && (this.lengths[index] ?? 0) < goal) index += 1;
    if (this.count === 1) index = 0;
    const a = Math.max(0, index - 1);
    const from = this.lengths[a] ?? 0;
    const span = (this.lengths[index] ?? 0) - from;
    const t = span > 1e-9 ? Math.min(1, Math.max(0, (goal - from) / span)) : 1;
    out.x =
      (this.points[a * 3] ?? 0) + ((this.points[index * 3] ?? 0) - (this.points[a * 3] ?? 0)) * t;
    out.y =
      (this.points[a * 3 + 1] ?? 0) +
      ((this.points[index * 3 + 1] ?? 0) - (this.points[a * 3 + 1] ?? 0)) * t;
    out.z =
      (this.points[a * 3 + 2] ?? 0) +
      ((this.points[index * 3 + 2] ?? 0) - (this.points[a * 3 + 2] ?? 0)) * t;
    return out;
  }

  /** The end of the way (the top of the bank), into `out`. */
  end(out: Point3): Point3 {
    return this.at(out, 1);
  }

  /** The share of the way at which the magnet breaks the surface (0 when it starts above it). */
  surfaceShare(): number {
    for (let index = 0; index < this.count; index += 1) {
      if ((this.points[index * 3 + 1] ?? 0) >= this.water) {
        if (index === 0) return 0;
        const ya = this.points[index * 3 - 2] ?? 0;
        const yb = this.points[index * 3 + 1] ?? 0;
        const t = yb > ya ? (this.water - ya) / (yb - ya) : 1;
        const from = this.lengths[index - 1] ?? 0;
        const to = this.lengths[index] ?? 0;
        return this.total > 0 ? (from + (to - from) * t) / this.total : 0;
      }
    }
    return 1;
  }
}
