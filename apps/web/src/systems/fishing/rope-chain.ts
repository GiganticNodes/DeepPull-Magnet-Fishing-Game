import type { Point3 } from './line-path.ts';
import type { RigStage } from './rig-stage.ts';
import { GRAVITY } from './throw-motion.ts';

/**
 * The magnet's rope and the magnet in the hand as light physics (presentation only, never game
 * state). Pure TypeScript on preallocated arrays: a step allocates nothing.
 *
 * - `HandPendulum`: the magnet hanging from the fist on its short drop of rope. The fist moves
 *   with the figure; the magnet swings under it, lags behind a quick move, and whips round in a
 *   throw, held at the rope's length (a rope pulls, it never pushes).
 * - `RopeChain`: a rope as a fixed number of points joined by rope segments (position Verlet).
 *   Both ends follow what holds them (the hands, the magnet, a coil on the ground). The rope pays
 *   out as long as the rig lets it (`length`), sags under gravity, drifts a little in the breeze
 *   while it flies, sinks slowly in the water (a braided rope is a little heavier than water),
 *   rests on the bank, the deck, the quay's edge, and the bed (`RopeGround`: its points and its
 *   segments, so it bends over an edge instead of cutting through it), and pulls straight when
 *   the rig shortens it to the length of the way over the ground (`CastGround.tautLength`).
 */

/** The world under the rope: the lowest it may go at a point, and the water's surface. */
export interface RopeGround {
  /** The bank, a jetty deck, or the lakebed at `(x, z)`. */
  floorAt(x: number, z: number): number;
  /** The water's surface height. */
  readonly water: number;
  /**
   * How far the segment from `a` to `b` has to rise to clear the ground between its ends (an
   * edge it would cut through), meters, 0 when it is clear. `liftShare` then says where along
   * the segment (0 at `a`, 1 at `b`) the ground pressed hardest.
   */
  segmentLift?(ax: number, ay: number, az: number, bx: number, by: number, bz: number): number;
  readonly liftShare?: number;
  /**
   * How far a point inside the ground at `(x, y, z)` has to move out through a wall's face (the
   * horizontal step, x and z, written into `out`) when that is a shorter way out than up onto
   * the floor. False when the floor is the way out (or there is no wall): the rope then rests on
   * the floor. A point hanging against a quay wall stays against it instead of jumping onto the
   * quay's top.
   */
  wallOut?(x: number, y: number, z: number, out: Point3): boolean;
}

/** The step out of a wall, written by `RopeGround.wallOut`. */
const OUT: Point3 = { x: 0, y: 0, z: 0 };

/** The longest physics step, seconds: longer frames are split. */
const STEP = 1 / 120;
/** Frames longer than this (a hitch, a hidden tab) are cut short instead of simulated. */
const LONGEST_FRAME = 0.1;
/** Rounds of the segment constraints per step. */
const ROUNDS = 12;
/** Share of the velocity a point keeps per step in the air and in the water. */
const AIR_KEEP = 0.998;
const WATER_KEEP = 0.9;
/**
 * In the water a braided rope weighs a little more than the water it displaces: it sinks slowly
 * (meters per second squared before the drag), so from where it enters it goes down toward the
 * magnet and never lies above the surface out there.
 */
export const UNDER_GRAVITY = 1.2;
/** Share of the sliding speed a point keeps where it lies on the ground. */
const GROUND_KEEP = 0.4;

/** The magnet in the hand: a point held at the rope's length under a moving pivot. */
export class HandPendulum {
  readonly position: Point3 = { x: 0, y: 0, z: 0 };
  private readonly previous: Point3 = { x: 0, y: 0, z: 0 };
  /** False until the first `reset`: the first step hangs it straight under the pivot. */
  private placed = false;
  /** The length of the last physics step, seconds. */
  private lastStep = STEP;

  /** Puts the magnet at `at`, still. */
  reset(at: Point3): void {
    this.position.x = at.x;
    this.position.y = at.y;
    this.position.z = at.z;
    this.previous.x = at.x;
    this.previous.y = at.y;
    this.previous.z = at.z;
    this.placed = true;
  }

  /** True once it was placed. */
  get ready(): boolean {
    return this.placed;
  }

  /**
   * One frame of `seconds`: gravity, a little air drag (`keep` of the speed per step), and the
   * rope of `length` meters to `pivot`. A magnet never placed starts hanging straight down.
   */
  step(seconds: number, pivot: Point3, length: number, keep = 0.995): void {
    if (!this.placed) {
      this.reset({ x: pivot.x, y: pivot.y - length, z: pivot.z });
      return;
    }
    let left = Math.min(LONGEST_FRAME, Number.isFinite(seconds) ? Math.max(0, seconds) : 0);
    const p = this.position;
    const q = this.previous;
    while (left > 1e-6) {
      const h = Math.min(STEP, left);
      left -= h;
      this.lastStep = h;
      const vx = (p.x - q.x) * keep;
      const vy = (p.y - q.y) * keep;
      const vz = (p.z - q.z) * keep;
      q.x = p.x;
      q.y = p.y;
      q.z = p.z;
      p.x += vx;
      p.y += vy - GRAVITY * h * h;
      p.z += vz;
      // The rope holds it at its length from the fist.
      const dx = p.x - pivot.x;
      const dy = p.y - pivot.y;
      const dz = p.z - pivot.z;
      const distance = Math.hypot(dx, dy, dz);
      if (distance > length && distance > 1e-9) {
        const scale = length / distance;
        p.x = pivot.x + dx * scale;
        p.y = pivot.y + dy * scale;
        p.z = pivot.z + dz * scale;
      }
    }
  }

  /** The magnet's velocity over the last step, meters per second, written into `out`. */
  velocity(out: Point3): Point3 {
    out.x = (this.position.x - this.previous.x) / this.lastStep;
    out.y = (this.position.y - this.previous.y) / this.lastStep;
    out.z = (this.position.z - this.previous.z) / this.lastStep;
    return out;
  }
}

/** A rope as a chain of points from its first end (a hand) to its last (the magnet, a hand). */
export class RopeChain {
  /** The points, x, y, z each, hand first. */
  readonly points: Float32Array;
  private readonly previous: Float32Array;
  /** The number of points. */
  readonly count: number;
  /** The sideways breeze while the rope is in the air, meters per second squared (x, z). */
  windX = 0;
  windZ = 0;

  constructor(segments: number) {
    this.count = Math.max(2, Math.floor(segments) + 1);
    this.points = new Float32Array(this.count * 3);
    this.previous = new Float32Array(this.count * 3);
  }

  /** Lays the rope still and straight from `from` to `to`. */
  reset(from: Point3, to: Point3): void {
    const last = this.count - 1;
    for (let index = 0; index <= last; index += 1) {
      const t = index / last;
      const at = index * 3;
      this.points[at] = from.x + (to.x - from.x) * t;
      this.points[at + 1] = from.y + (to.y - from.y) * t;
      this.points[at + 2] = from.z + (to.z - from.z) * t;
    }
    this.previous.set(this.points);
  }

  /** The length of the rope as it lies now, meters. */
  measure(): number {
    let total = 0;
    for (let index = 1; index < this.count; index += 1) {
      const at = index * 3;
      total += Math.hypot(
        (this.points[at] ?? 0) - (this.points[at - 3] ?? 0),
        (this.points[at + 1] ?? 0) - (this.points[at - 2] ?? 0),
        (this.points[at + 2] ?? 0) - (this.points[at - 1] ?? 0),
      );
    }
    return total;
  }

  /**
   * One frame of `seconds`: the ends move to `from` (the hand) and `to` (the magnet's eye), the
   * points between fall, float, and drift, and the segments hold the rope to `length` meters at
   * most (shorter than the ends' distance pulls it straight).
   */
  step(seconds: number, from: Point3, to: Point3, length: number, ground: RopeGround): void {
    const frame = Math.min(LONGEST_FRAME, Number.isFinite(seconds) ? Math.max(0, seconds) : 0);
    if (frame <= 0) return;
    const steps = Math.max(1, Math.ceil(frame / STEP));
    const h = frame / steps;
    const last = this.count - 1;
    const rest = Math.max(1e-3, Number.isFinite(length) ? length : 0) / last;
    const p = this.points;
    const q = this.previous;
    for (let step = 1; step <= steps; step += 1) {
      // The ends move along their way over the frame.
      const share = step / steps;
      const endX = (q[last * 3] ?? to.x) + (to.x - (q[last * 3] ?? to.x)) * share;
      const endY = (q[last * 3 + 1] ?? to.y) + (to.y - (q[last * 3 + 1] ?? to.y)) * share;
      const endZ = (q[last * 3 + 2] ?? to.z) + (to.z - (q[last * 3 + 2] ?? to.z)) * share;
      // Free points: Verlet with gravity, the breeze in the air, and the water's lift and drag.
      for (let index = 1; index < last; index += 1) {
        const at = index * 3;
        const x = p[at] ?? 0;
        const y = p[at + 1] ?? 0;
        const z = p[at + 2] ?? 0;
        const under = y < ground.water;
        const keep = under ? WATER_KEEP : AIR_KEEP;
        const ax = under ? 0 : this.windX;
        const ay = under ? -UNDER_GRAVITY : -GRAVITY;
        const az = under ? 0 : this.windZ;
        p[at] = x + (x - (q[at] ?? x)) * keep + ax * h * h;
        p[at + 1] = y + (y - (q[at + 1] ?? y)) * keep + ay * h * h;
        p[at + 2] = z + (z - (q[at + 2] ?? z)) * keep + az * h * h;
        q[at] = x;
        q[at + 1] = y;
        q[at + 2] = z;
      }
      p[0] = from.x;
      p[1] = from.y;
      p[2] = from.z;
      p[last * 3] = endX;
      p[last * 3 + 1] = endY;
      p[last * 3 + 2] = endZ;
      // Sweeps both ways in turn, so a pull at either end travels along the whole rope.
      for (let round = 0; round < ROUNDS; round += 1) {
        if (round % 2 === 0) {
          for (let index = 0; index < last; index += 1) this.hold(index, rest, last);
        } else {
          for (let index = last - 1; index >= 0; index -= 1) this.hold(index, rest, last);
        }
      }
      // The bank, a deck, and the bed hold the rope up; it does not slide where it lies.
      for (let index = 1; index < last; index += 1) {
        const at = index * 3;
        const x = p[at] ?? 0;
        const z = p[at + 2] ?? 0;
        const y = p[at + 1] ?? 0;
        const floor = ground.floorAt(x, z);
        if (y >= floor) continue;
        if (ground.wallOut?.(x, y, z, OUT) === true) {
          // Out against the wall's face: it slides down the wall, it does not jump onto it.
          p[at] = x + OUT.x;
          p[at + 2] = z + OUT.z;
          q[at] = (q[at] ?? x) + OUT.x;
          q[at + 2] = (q[at + 2] ?? z) + OUT.z;
          continue;
        }
        p[at + 1] = floor;
        q[at + 1] = floor;
        q[at] = x + ((q[at] ?? x) - x) * GROUND_KEEP;
        q[at + 2] = z + ((q[at + 2] ?? z) - z) * GROUND_KEEP;
      }
      // A segment over an edge rests on it instead of cutting through.
      if (ground.segmentLift !== undefined) {
        for (let index = 0; index < last; index += 1) this.clear(index, last, ground);
      }
    }
    // The ends' last positions, as the next frame's starting point.
    q[0] = from.x;
    q[1] = from.y;
    q[2] = from.z;
    q[last * 3] = to.x;
    q[last * 3 + 1] = to.y;
    q[last * 3 + 2] = to.z;
  }

  /**
   * Moves segment `index` (its free ends) off an edge it would cut through: square to the
   * segment, up and out of the ground, so a rope hanging down a wall swings out over its edge
   * and lies against it instead of climbing into the air, and one across a deck is lifted.
   */
  private clear(index: number, last: number, ground: RopeGround): void {
    const p = this.points;
    const a = index * 3;
    const b = a + 3;
    const ax = p[a] ?? 0;
    const ay = p[a + 1] ?? 0;
    const az = p[a + 2] ?? 0;
    const bx = p[b] ?? 0;
    const by = p[b + 1] ?? 0;
    const bz = p[b + 2] ?? 0;
    const lift = ground.segmentLift?.(ax, ay, az, bx, by, bz) ?? 0;
    if (lift <= 1e-5) return;
    const pinnedA = index === 0;
    const pinnedB = index + 1 === last;
    if (pinnedA && pinnedB) return;
    // The segment's normal in its upright plane, pointing up: out from a wall it hangs down,
    // up from a deck it lies across. The gap at the edge square to the segment is the lift
    // times the share of the segment that runs level.
    const dx = bx - ax;
    const dy = by - ay;
    const dz = bz - az;
    const span = Math.hypot(dx, dy, dz);
    const level = Math.hypot(dx, dz);
    if (span < 1e-6 || level < 1e-6) return;
    const uy = dy / span;
    const nx = (-uy * dx) / level;
    const ny = level / span;
    const nz = (-uy * dz) / level;
    const gap = (lift * level) / span;
    const share = Math.min(1, Math.max(0, ground.liftShare ?? 0.5));
    // A free end alone takes the whole move where the ground pressed, scaled by its lever.
    const moveA = pinnedA ? 0 : pinnedB ? gap / Math.max(0.15, 1 - share) : gap;
    const moveB = pinnedB ? 0 : pinnedA ? gap / Math.max(0.15, share) : gap;
    if (moveA > 0) this.shift(a, nx * moveA, ny * moveA, nz * moveA);
    if (moveB > 0) this.shift(b, nx * moveB, ny * moveB, nz * moveB);
  }

  /** Moves the point at `at` (and its last position, so it gains no speed) by a step. */
  private shift(at: number, x: number, y: number, z: number): void {
    const p = this.points;
    const q = this.previous;
    p[at] = (p[at] ?? 0) + x;
    p[at + 1] = (p[at + 1] ?? 0) + y;
    p[at + 2] = (p[at + 2] ?? 0) + z;
    q[at] = (q[at] ?? 0) + x;
    q[at + 1] = (q[at + 1] ?? 0) + y;
    q[at + 2] = (q[at + 2] ?? 0) + z;
  }

  /** Pulls a segment back to `rest` if it is longer (a rope never pushes). Ends are pinned. */
  private hold(index: number, rest: number, last: number): void {
    const p = this.points;
    const a = index * 3;
    const b = a + 3;
    const dx = (p[b] ?? 0) - (p[a] ?? 0);
    const dy = (p[b + 1] ?? 0) - (p[a + 1] ?? 0);
    const dz = (p[b + 2] ?? 0) - (p[a + 2] ?? 0);
    const distance = Math.hypot(dx, dy, dz);
    if (distance <= rest || distance < 1e-9) return;
    const weightA = index === 0 ? 0 : 1;
    const weightB = index + 1 === last ? 0 : 1;
    const total = weightA + weightB;
    if (total === 0) return;
    const pull = (distance - rest) / distance / total;
    p[a] = (p[a] ?? 0) + dx * pull * weightA;
    p[a + 1] = (p[a + 1] ?? 0) + dy * pull * weightA;
    p[a + 2] = (p[a + 2] ?? 0) + dz * pull * weightA;
    p[b] = (p[b] ?? 0) - dx * pull * weightB;
    p[b + 1] = (p[b + 1] ?? 0) - dy * pull * weightB;
    p[b + 2] = (p[b + 2] ?? 0) - dz * pull * weightB;
  }
}

/** A drop this deep from one sample to the next is a wall or a quay's edge, not a slope, meters. */
export const EDGE_STEP = 0.5;
/** A rope against a wall hangs this far off its face, meters. */
const WALL_GAP = 0.01;

/**
 * The ground under a cast along the line from the angler's stance toward the landing point, from
 * samples taken once per cast: the bank or the deck under the angler's feet out to `deckMeters`,
 * then what the samples say (the bed over water, the water's surface where there is no bed
 * height). Points off the line read the nearest sample along it. The bank's edge (where the
 * ground first goes under the water: a quay's wall, a jetty's end, or the waterline of a sloping
 * bank) is found from the samples and may be refined by the caller (`setEdge`).
 */
export class CastGround implements RopeGround {
  water = 0;
  /** Where along the segment the last `segmentLift` pressed hardest (0 to 1). */
  liftShare = 0.5;
  private stanceX = 0;
  private stanceZ = 0;
  private dirX = 0;
  private dirZ = 1;
  private feet = 0;
  private deck = 0.7;
  private spacing = 1;
  private readonly floors: Float32Array;
  private used = 0;
  /** The first sample under the water past the bank, or -1 (no water along the line). */
  private edgeIndex = -1;
  private edge = Number.POSITIVE_INFINITY;
  private top = 0;
  /** The upper hull of the taut line, along and height pairs (`tautLength`). */
  private readonly hull: Float32Array;

  constructor(samples: number) {
    this.floors = new Float32Array(Math.max(2, samples));
    this.hull = new Float32Array((this.floors.length + 4) * 2);
  }

  /** How many samples it holds at most. */
  get capacity(): number {
    return this.floors.length;
  }

  /** Meters from the stance along the line to the bank's edge (Infinity without water). */
  get edgeAlong(): number {
    return this.edge;
  }

  /** The height of the bank at its edge (the deck, the quay's top, or the waterline). */
  get edgeTop(): number {
    return this.top;
  }

  /** The angler's feet. */
  get feetHeight(): number {
    return this.feet;
  }

  /**
   * Starts a new line from the stance `(x, z)` along `heading` direction `(dirX, dirZ)` with the
   * feet at `feet` and the water at `water`. Then `setSample` fills the floors every `spacing`
   * meters from the stance, and `findEdge` finds the bank's edge.
   */
  begin(
    x: number,
    z: number,
    dirX: number,
    dirZ: number,
    feet: number,
    water: number,
    spacing: number,
    deckMeters = 0.7,
  ): void {
    const length = Math.hypot(dirX, dirZ) || 1;
    this.stanceX = x;
    this.stanceZ = z;
    this.dirX = dirX / length;
    this.dirZ = dirZ / length;
    this.feet = feet;
    this.water = water;
    this.spacing = Math.max(0.05, spacing);
    this.deck = deckMeters;
    this.used = 0;
    this.edgeIndex = -1;
    this.edge = Number.POSITIVE_INFINITY;
    this.top = feet;
  }

  /** The floor of the sample `index` (meters out along the line, times the spacing). */
  setSample(index: number, floor: number): void {
    if (index < 0 || index >= this.floors.length) return;
    this.floors[index] = floor;
    this.used = Math.max(this.used, index + 1);
  }

  /** Meters between two samples. */
  get sampleSpacing(): number {
    return this.spacing;
  }

  /**
   * Finds the bank's edge from the samples: the first sample past the deck whose floor is under
   * the water, or at the foot of a wall that drops to about the water's height. The edge lies
   * between it and the one before, where the floor crosses the water (a slope), or halfway (a
   * wall, refined by `setEdge`). Returns that sample's index, or -1.
   */
  findEdge(): number {
    this.edgeIndex = -1;
    this.edge = Number.POSITIVE_INFINITY;
    this.top = this.feet;
    for (let index = 1; index < this.used; index += 1) {
      const floor = this.floors[index] ?? this.water;
      if (index * this.spacing <= this.deck) continue;
      const before = index - 1 === 0 ? this.feet : (this.floors[index - 1] ?? this.feet);
      // Under the water, or at the foot of a wall that drops to about the water's height.
      const wall = before - floor > EDGE_STEP && floor < this.water + EDGE_STEP / 2;
      if (floor >= this.water - 0.02 && !wall) continue;
      this.edgeIndex = index;
      this.top = before;
      const drop = before - floor;
      const share =
        drop > EDGE_STEP ? 0.5 : Math.min(1, Math.max(0, (before - this.water) / (drop || 1)));
      this.edge = (index - 1 + share) * this.spacing;
      return index;
    }
    return -1;
  }

  /** Sets the edge found more closely by the caller: `along` meters out, the bank `top` high. */
  setEdge(along: number, top: number): void {
    if (this.edgeIndex < 0 || !Number.isFinite(along)) return;
    const low = (this.edgeIndex - 1) * this.spacing;
    const high = this.edgeIndex * this.spacing;
    this.edge = Math.min(high, Math.max(low, along));
    if (Number.isFinite(top)) this.top = top;
  }

  /** The world point of sample `index`, written into `out` (x and z). */
  samplePoint(index: number, out: Point3): Point3 {
    return this.pointAlong(index * this.spacing, this.water, out);
  }

  /** The world point `along` meters out on the line at height `y`, written into `out`. */
  pointAlong(along: number, y: number, out: Point3): Point3 {
    out.x = this.stanceX + this.dirX * along;
    out.z = this.stanceZ + this.dirZ * along;
    out.y = y;
    return out;
  }

  /** Meters out along the line of the point `(x, z)`. */
  alongOf(x: number, z: number): number {
    return (x - this.stanceX) * this.dirX + (z - this.stanceZ) * this.dirZ;
  }

  /** Meters off the line (to its left) of the point `(x, z)`. */
  private acrossOf(x: number, z: number): number {
    return (x - this.stanceX) * -this.dirZ + (z - this.stanceZ) * this.dirX;
  }

  floorAt(x: number, z: number): number {
    return this.floorAlong(this.alongOf(x, z));
  }

  /** The floor `along` meters out on the line. */
  floorAlong(along: number): number {
    if (along <= this.deck || this.used === 0) return this.feet;
    const at = this.edgeIndex;
    if (this.walled) {
      // A wall: the bank's top up to the edge, the water's floor right past it.
      if (along > (at - 1) * this.spacing && along <= this.edge) return this.top;
      if (along > this.edge && along <= at * this.spacing) return this.floors[at] ?? this.water;
    }
    const index = Math.min(this.used - 1, Math.max(0, along / this.spacing));
    const low = Math.floor(index);
    const high = Math.min(this.used - 1, low + 1);
    const t = index - low;
    const a = low === 0 ? this.feet : (this.floors[low] ?? this.water);
    const b = this.floors[high] ?? this.water;
    return a + (b - a) * t;
  }

  /** True when the bank ends in a wall (a quay or a jetty's end) rather than a slope. */
  private get walled(): boolean {
    const at = this.edgeIndex;
    return at > 0 && this.top - (this.floors[at] ?? this.top) > EDGE_STEP;
  }

  wallOut(x: number, y: number, z: number, out: Point3): boolean {
    if (!this.walled) return false;
    const along = this.alongOf(x, z);
    if (along > this.edge || y >= this.top) return false;
    const step = this.edge + WALL_GAP - along;
    if (step >= this.top - y) return false;
    out.x = this.dirX * step;
    out.y = 0;
    out.z = this.dirZ * step;
    return true;
  }

  // The segment `segmentLift` checks, and the worst it found so far (no closure per call).
  private segA = 0;
  private segAY = 0;
  private segB = 0;
  private segBY = 0;
  private worst = 0;

  /** Checks the ground at `along` under the segment being lifted. */
  private consider(along: number): void {
    const t = (along - this.segA) / (this.segB - this.segA);
    if (t <= 0 || t >= 1) return;
    const deficit = this.floorAlong(along) - (this.segAY + (this.segBY - this.segAY) * t);
    if (deficit > this.worst) {
      this.worst = deficit;
      this.liftShare = t;
    }
  }

  segmentLift(ax: number, ay: number, az: number, bx: number, by: number, bz: number): number {
    this.segA = this.alongOf(ax, az);
    this.segB = this.alongOf(bx, bz);
    this.segAY = ay;
    this.segBY = by;
    this.worst = 0;
    this.liftShare = 0.5;
    if (Math.abs(this.segB - this.segA) < 1e-4) return 0;
    const low = Math.min(this.segA, this.segB);
    const high = Math.max(this.segA, this.segB);
    // The deck's end, the bank's edge (both sides of a wall), and the samples between the ends.
    this.consider(this.deck + 1e-4);
    if (Number.isFinite(this.edge)) {
      this.consider(this.edge - 1e-4);
      this.consider(this.edge + 1e-4);
    }
    const first = Math.max(1, Math.ceil(low / this.spacing));
    const last = Math.min(this.used - 1, Math.floor(high / this.spacing));
    for (let index = first; index <= last; index += 1) this.consider(index * this.spacing);
    return this.worst;
  }

  /** Points on the upper hull of the taut line so far. */
  private hullCount = 0;

  /** Adds a point to the upper hull, from left to right, dropping those it hides. */
  private hullPush(along: number, height: number): void {
    const hull = this.hull;
    while (this.hullCount >= 2) {
      const at = this.hullCount;
      const ox = hull[(at - 2) * 2] ?? 0;
      const oy = hull[(at - 2) * 2 + 1] ?? 0;
      const px = hull[(at - 1) * 2] ?? 0;
      const py = hull[(at - 1) * 2 + 1] ?? 0;
      // A clockwise turn keeps the middle point; anything else lies under the new line.
      if ((px - ox) * (height - oy) - (py - oy) * (along - ox) < 0) break;
      this.hullCount -= 1;
    }
    if (this.hullCount * 2 + 1 >= hull.length) return;
    hull[this.hullCount * 2] = along;
    hull[this.hullCount * 2 + 1] = height;
    this.hullCount += 1;
  }

  /**
   * The length of a taut rope from `from` to `to` over the ground along the line: straight where
   * nothing is in the way, bent over an edge or a deck it has to clear (the upper hull of the
   * ends and the ground between them), with the ends' offset across the line added.
   */
  tautLength(from: Point3, to: Point3): number {
    const forward = this.alongOf(from.x, from.z) <= this.alongOf(to.x, to.z);
    const near = forward ? from : to;
    const far = forward ? to : from;
    const sa = this.alongOf(near.x, near.z);
    const sb = this.alongOf(far.x, far.z);
    this.hullCount = 0;
    this.hullPush(sa, near.y);
    if (this.deck > sa && this.deck < sb) this.hullPush(this.deck, this.feet);
    const corner = Number.isFinite(this.edge) && this.edge > sa && this.edge < sb;
    let cornerDone = !corner;
    const first = Math.max(1, Math.ceil(sa / this.spacing));
    const last = Math.min(this.used - 1, Math.floor(sb / this.spacing));
    for (let index = first; index <= last; index += 1) {
      const along = index * this.spacing;
      if (along <= this.deck) continue;
      if (!cornerDone && along > this.edge) {
        this.hullPush(this.edge, this.top);
        cornerDone = true;
      }
      this.hullPush(along, this.floorAlong(along));
    }
    if (!cornerDone) this.hullPush(this.edge, this.top);
    this.hullPush(sb, far.y);
    const hull = this.hull;
    let length = 0;
    for (let index = 1; index < this.hullCount; index += 1) {
      length += Math.hypot(
        (hull[index * 2] ?? 0) - (hull[index * 2 - 2] ?? 0),
        (hull[index * 2 + 1] ?? 0) - (hull[index * 2 - 1] ?? 0),
      );
    }
    const across = this.acrossOf(to.x, to.z) - this.acrossOf(from.x, from.z);
    return Math.hypot(length, across);
  }

  /**
   * The length of rope that hangs from `from` over the bank's edge and down to the water at its
   * foot, then runs under the water to `to` (the sinking magnet): the rope the angler gives so the
   * line lies along the wall or the bank instead of hanging across the air. Without an edge on
   * the line, the taut length.
   */
  drapedLength(from: Point3, to: Point3): number {
    if (!Number.isFinite(this.edge)) return this.tautLength(from, to);
    const foot = this.pointAlong(this.edge + 0.05, this.water, FOOT);
    return this.tautLength(from, foot) + Math.hypot(to.x - foot.x, to.y - foot.y, to.z - foot.z);
  }
}

const FOOT: Point3 = { x: 0, y: 0, z: 0 };

/** How far a thrown rope pays out past the distance from the hand to the magnet, as a share. */
export const PAYOUT_SHARE = 0.04;
/** And the rope that runs out on top, meters: it is never quite straight in the air. */
export const PAYOUT_EXTRA = 0.25;
/** The slack given past the draped length while the magnet sinks, as a share and in meters. */
export const LANDED_SHARE = 0.03;
export const LANDED_EXTRA = 0.4;
/** A taut line is a hair shorter than the way over the ground, so it pulls straight. */
export const TAUT_SHARE = 0.997;
/** A line given up or coming back empty lies this much longer than its ends' distance. */
export const SLACK_SHARE = 1.12;

/**
 * Meters of rope out from the hand in a stage of the cast, from `current` over a frame of
 * `delta` seconds. `taut` is the length of a straight line from the hand to the magnet's eye
 * over the ground (`CastGround.tautLength`), `draped` the length that lies down the bank or the
 * wall to the water and on to the magnet (`CastGround.drapedLength`, the taut length when
 * omitted): the rope runs out freely behind the flying magnet, is let down along the bank while
 * the magnet sinks, is taken in until taut as the line tightens and while it pulls, and lies
 * slack again when the angler gives up or the empty line comes back.
 */
export function paidOutLength(
  stage: RigStage | 'rest',
  taut: number,
  current: number,
  delta: number,
  draped = taut,
): number {
  const span = Number.isFinite(taut) ? Math.max(0, taut) : 0;
  const hang = Number.isFinite(draped) ? Math.max(span, draped) : span;
  const now = Number.isFinite(current) ? Math.max(0, current) : span;
  const dt = Number.isFinite(delta) ? Math.max(0, delta) : 0;
  switch (stage) {
    case 'flight':
      return Math.max(now, span * (1 + PAYOUT_SHARE) + PAYOUT_EXTRA);
    case 'sink':
      return Math.max(now, hang * (1 + LANDED_SHARE) + LANDED_EXTRA);
    case 'tighten':
      return easeToward(now, span * TAUT_SHARE, 2.5, dt);
    case 'pull':
    case 'stuck':
    case 'surface':
      return Math.min(easeToward(now, span * TAUT_SHARE, 6, dt), Math.max(now, span * TAUT_SHARE));
    case 'giveUp':
    case 'slack':
    case 'blast':
      return easeToward(now, span * SLACK_SHARE, 3, dt);
    default:
      return span;
  }
}

/** `now` eased toward `target` at `rate` per second over `dt` seconds (no closure per frame). */
function easeToward(now: number, target: number, rate: number, dt: number): number {
  return now + (target - now) * (1 - Math.exp(-rate * dt));
}
