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
 * - `RopeChain`: the rope from the hand to the magnet once it is thrown, a fixed number of points
 *   joined by rope segments (position Verlet). Both ends follow the hand and the magnet. The rope
 *   pays out as long as the rig lets it (`length`), sags under gravity, drifts a little in the
 *   breeze while it flies, floats on the water and lies on it when slack, never goes into the
 *   bank or under the bed (`RopeGround`), and pulls straight when the rig shortens it below the
 *   distance between the ends (a taut line).
 */

/** The world under the rope: the lowest it may go at a point, and the water's surface. */
export interface RopeGround {
  /** The bank, a jetty deck, or the lakebed at `(x, z)`. */
  floorAt(x: number, z: number): number;
  /** The water's surface height. */
  readonly water: number;
}

/** The longest physics step, seconds: longer frames are split. */
const STEP = 1 / 120;
/** Frames longer than this (a hitch, a hidden tab) are cut short instead of simulated. */
const LONGEST_FRAME = 0.1;
/** Rounds of the segment constraints per step. */
const ROUNDS = 12;
/** Share of the velocity a point keeps per step in the air and in the water. */
const AIR_KEEP = 0.998;
const WATER_KEEP = 0.86;
/**
 * In the water the rope is about as heavy as the water it displaces: no gravity, and a point near
 * the surface is drawn up to it (per second squared per meter, at most `FLOAT_LIFT`), so a slack
 * rope lies on the surface while a taut one cuts straight through to the magnet.
 */
const FLOAT_STIFFNESS = 60;
const FLOAT_LIFT = 2.5;
/** How far under the surface a floating point rests, meters: the rope lies just in the water. */
const FLOAT_DEPTH = 0.01;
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

/** The rope as a chain of points from the hand (first) to the magnet (last). */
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
        let ax = 0;
        let ay = -GRAVITY;
        let az = 0;
        if (under) {
          ay = Math.min(FLOAT_LIFT, FLOAT_STIFFNESS * (ground.water - FLOAT_DEPTH - y));
        } else {
          ax = this.windX;
          az = this.windZ;
        }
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
        const floor = ground.floorAt(x, z);
        if ((p[at + 1] ?? 0) < floor) {
          p[at + 1] = floor;
          q[at + 1] = floor;
          q[at] = x + ((q[at] ?? x) - x) * GROUND_KEEP;
          q[at + 2] = z + ((q[at + 2] ?? z) - z) * GROUND_KEEP;
        }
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

/**
 * The ground under a cast along the line from the angler's stance toward the landing point, from
 * samples taken once per cast: the bank or the deck under the angler's feet out to `deckMeters`,
 * then what the samples say (the bed over water, the water's surface where there is no bed
 * height). Points off the line read the nearest sample along it.
 */
export class CastGround implements RopeGround {
  water = 0;
  private stanceX = 0;
  private stanceZ = 0;
  private dirX = 0;
  private dirZ = 1;
  private feet = 0;
  private deck = 0.7;
  private spacing = 1;
  private readonly floors: Float32Array;
  private used = 0;

  constructor(samples: number) {
    this.floors = new Float32Array(Math.max(2, samples));
  }

  /** How many samples it holds at most. */
  get capacity(): number {
    return this.floors.length;
  }

  /**
   * Starts a new line from the stance `(x, z)` along `heading` direction `(dirX, dirZ)` with the
   * feet at `feet` and the water at `water`. Then `setSample` fills the floors every `spacing`
   * meters from the stance.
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
  }

  /** The floor of the sample `index` (meters out along the line, times the spacing). */
  setSample(index: number, floor: number): void {
    if (index < 0 || index >= this.floors.length) return;
    this.floors[index] = floor;
    this.used = Math.max(this.used, index + 1);
  }

  /** The world point of sample `index`, written into `out` (x and z). */
  samplePoint(index: number, out: Point3): Point3 {
    out.x = this.stanceX + this.dirX * index * this.spacing;
    out.z = this.stanceZ + this.dirZ * index * this.spacing;
    out.y = this.water;
    return out;
  }

  floorAt(x: number, z: number): number {
    const along = (x - this.stanceX) * this.dirX + (z - this.stanceZ) * this.dirZ;
    if (along <= this.deck || this.used === 0) return this.feet;
    const index = Math.min(this.used - 1, Math.max(0, along / this.spacing));
    const low = Math.floor(index);
    const high = Math.min(this.used - 1, low + 1);
    const t = index - low;
    const a = this.floors[low] ?? this.water;
    const b = this.floors[high] ?? this.water;
    return a + (b - a) * t;
  }
}

/** How far a thrown rope pays out past the distance from the hand to the magnet, as a share. */
export const PAYOUT_SHARE = 0.04;
/** And the rope that runs out on top, meters: it is never quite straight in the air. */
export const PAYOUT_EXTRA = 0.25;
/** The slack that lands on the water with the magnet, as a share and in meters. */
export const LANDED_SHARE = 0.08;
export const LANDED_EXTRA = 0.6;
/** A taut line is a hair shorter than the distance of its ends, so it pulls straight. */
export const TAUT_SHARE = 0.985;
/** A line given up or coming back empty lies this much longer than its ends' distance. */
export const SLACK_SHARE = 1.12;

/**
 * Meters of rope out from the hand in a stage of the cast, from `current` over a frame of
 * `delta` seconds, with the hand and the magnet's eye `chord` meters apart: the rope runs out
 * freely behind the flying magnet, lands with some slack that lies on the water while the magnet
 * sinks, is taken in until taut as the line tightens and while it pulls, and lies slack again
 * when the angler gives up or the empty line comes back.
 */
export function paidOutLength(
  stage: RigStage | 'rest',
  chord: number,
  current: number,
  delta: number,
): number {
  const span = Number.isFinite(chord) ? Math.max(0, chord) : 0;
  const now = Number.isFinite(current) ? Math.max(0, current) : span;
  const dt = Number.isFinite(delta) ? Math.max(0, delta) : 0;
  switch (stage) {
    case 'flight':
      return Math.max(now, span * (1 + PAYOUT_SHARE) + PAYOUT_EXTRA);
    case 'sink':
      return Math.max(now, span * (1 + LANDED_SHARE) + LANDED_EXTRA);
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
