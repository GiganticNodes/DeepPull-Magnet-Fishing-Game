import { FOLIAGE_LOOKS, type FoliageKind } from './foliage-kinds.ts';

/**
 * The leaves that flutter off a plant when someone runs or drives through it (presentation
 * only): a few leaves thrown up and out of the plant, sized by the speed, that tumble down,
 * drift on a flutter, come to rest on the ground, and fade. A fixed pool of leaves, moved on the
 * CPU once per frame without allocating; the scene draws them as one instanced batch per kind.
 * Pure and deterministic (its own seeded random numbers).
 */

/** Leaves alive at most; a new burst takes the oldest when the pool is full. */
export const MAX_LEAVES = 72;
/** The most leaves one burst sheds. */
export const MAX_BURST = 12;
/** A walker sheds leaves only faster than this, in meters per second: a run, not a walk. */
export const RUSTLE_MIN_WALKER_SPEED = 2.2;
/** A vehicle sheds leaves only faster than this. */
export const RUSTLE_MIN_VEHICLE_SPEED = 2.5;
/** Meters through plants between two bursts: of a walker, of a vehicle. */
export const RUSTLE_WALKER_METERS = 0.9;
export const RUSTLE_VEHICLE_METERS = 2;

/** Gravity on a leaf and the air's hold on it (a leaf falls at about 0.9 m/s). */
const GRAVITY = 9.8;
const AIR_DRAG = 3.2;
const HORIZONTAL_DRAG = 1.6;
/** A leaf's flutter: sideways sway, meters per second squared, and its rate. */
const FLUTTER = 2.4;
const FLUTTER_RATE = 5.5;
/** How long a leaf lies on the ground before it is gone, and how long it fades. */
const REST_SECONDS = 0.8;
const FADE_SECONDS = 0.35;

export interface Leaf {
  alive: boolean;
  kind: FoliageKind;
  age: number;
  life: number;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  /** The ground it lands on. */
  floor: number;
  /** Turn about its own axes, radians, and their rates. */
  pitch: number;
  yaw: number;
  roll: number;
  spinPitch: number;
  spinYaw: number;
  spinRoll: number;
  phase: number;
  size: number;
  /** Seconds since it landed, -1 while it flies. */
  rested: number;
}

function deadLeaf(): Leaf {
  return {
    alive: false,
    kind: 'bush',
    age: 0,
    life: 0,
    x: 0,
    y: 0,
    z: 0,
    vx: 0,
    vy: 0,
    vz: 0,
    floor: 0,
    pitch: 0,
    yaw: 0,
    roll: 0,
    spinPitch: 0,
    spinYaw: 0,
    spinRoll: 0,
    phase: 0,
    size: 0,
    rested: -1,
  };
}

/** How many leaves a plant of `kind` sheds for one passing at `speed` meters per second. */
export function burstSize(kind: FoliageKind, speed: number): number {
  if (speed <= 0) return 0;
  return Math.max(1, Math.min(MAX_BURST, Math.round(FOLIAGE_LOOKS[kind].leaves * speed)));
}

/** Where a burst comes from: the plant, and the one passing through it. */
export interface BurstSource {
  readonly kind: FoliageKind;
  /** Where the leaves leave from: the body's place, inside the plant. */
  readonly x: number;
  readonly z: number;
  /** The plant's base and height. */
  readonly base: number;
  readonly height: number;
  /** The velocity of the one passing through, meters per second. */
  readonly vx: number;
  readonly vz: number;
}

/** The scale of one leaf, by the leaf's random size. */
const LEAF_SIZES: readonly [number, number] = [0.05, 0.09];

export class LeafBurst {
  readonly leaves: readonly Leaf[] = Array.from({ length: MAX_LEAVES }, deadLeaf);
  private seed: number;

  constructor(seed = 0x1eaf) {
    this.seed = seed >>> 0 || 1;
  }

  /** Leaves in the air or on the ground now. */
  get alive(): number {
    let count = 0;
    for (const leaf of this.leaves) if (leaf.alive) count += 1;
    return count;
  }

  /** Sheds `count` leaves from a plant. */
  emit(source: BurstSource, count: number): void {
    const speed = Math.hypot(source.vx, source.vz);
    for (let index = 0; index < count; index += 1) {
      const leaf = this.slot();
      const angle = this.random() * Math.PI * 2;
      const out = 0.4 + this.random() * 0.9 + speed * 0.12;
      leaf.alive = true;
      leaf.kind = source.kind;
      leaf.age = 0;
      leaf.life = 1.6 + this.random() * 0.9;
      leaf.x = source.x + Math.cos(angle) * 0.25;
      leaf.z = source.z + Math.sin(angle) * 0.25;
      leaf.y = source.base + source.height * (0.45 + this.random() * 0.5);
      // Up and out of the plant, and carried a little along the way of the one passing.
      leaf.vx = Math.cos(angle) * out + source.vx * 0.25;
      leaf.vz = Math.sin(angle) * out + source.vz * 0.25;
      leaf.vy = 1.1 + this.random() * 1.3 + speed * 0.08;
      leaf.floor = source.base + 0.01;
      leaf.pitch = this.random() * Math.PI * 2;
      leaf.yaw = this.random() * Math.PI * 2;
      leaf.roll = this.random() * Math.PI * 2;
      leaf.spinPitch = (this.random() - 0.5) * 14;
      leaf.spinYaw = (this.random() - 0.5) * 6;
      leaf.spinRoll = (this.random() - 0.5) * 10;
      leaf.phase = this.random() * Math.PI * 2;
      leaf.size = LEAF_SIZES[0] + (LEAF_SIZES[1] - LEAF_SIZES[0]) * this.random();
      leaf.rested = -1;
    }
  }

  /** Moves every leaf by `dt` seconds. */
  step(dt: number): void {
    const t = Math.max(0, Math.min(dt, 0.1));
    if (t === 0) return;
    for (const leaf of this.leaves) {
      if (!leaf.alive) continue;
      leaf.age += t;
      if (leaf.rested >= 0) {
        leaf.rested += t;
        if (leaf.rested >= REST_SECONDS || leaf.age >= leaf.life + REST_SECONDS) {
          leaf.alive = false;
        }
        continue;
      }
      // Falling with the air's hold, swaying sideways on a flutter.
      const flutter = Math.sin(leaf.age * FLUTTER_RATE + leaf.phase) * FLUTTER;
      leaf.vy += (-GRAVITY - AIR_DRAG * leaf.vy) * t;
      leaf.vx += (flutter * Math.cos(leaf.phase) - HORIZONTAL_DRAG * leaf.vx) * t;
      leaf.vz += (flutter * Math.sin(leaf.phase) - HORIZONTAL_DRAG * leaf.vz) * t;
      leaf.x += leaf.vx * t;
      leaf.y += leaf.vy * t;
      leaf.z += leaf.vz * t;
      leaf.pitch += leaf.spinPitch * t;
      leaf.yaw += leaf.spinYaw * t;
      leaf.roll += leaf.spinRoll * t;
      if (leaf.y <= leaf.floor) {
        // On the ground: flat, still, and fading.
        leaf.y = leaf.floor;
        leaf.vx = 0;
        leaf.vy = 0;
        leaf.vz = 0;
        leaf.pitch = 0;
        leaf.roll = 0;
        leaf.rested = 0;
      } else if (leaf.age >= leaf.life) {
        leaf.rested = Math.max(0, REST_SECONDS - FADE_SECONDS);
      }
    }
  }

  /** The drawn scale of a leaf: full while it flies, shrinking as it fades on the ground. */
  scaleOf(leaf: Leaf): number {
    if (!leaf.alive) return 0;
    const grow = Math.min(1, leaf.age / 0.08);
    if (leaf.rested < 0) return leaf.size * grow;
    const left = REST_SECONDS - leaf.rested;
    return leaf.size * Math.max(0, Math.min(1, left / FADE_SECONDS));
  }

  private slot(): Leaf {
    let oldest = this.leaves[0] ?? deadLeaf();
    for (const leaf of this.leaves) {
      if (!leaf.alive) return leaf;
      if (leaf.age > oldest.age) oldest = leaf;
    }
    return oldest;
  }

  /** A number in [0, 1), xorshift. */
  private random(): number {
    let x = this.seed;
    x ^= x << 13;
    x >>>= 0;
    x ^= x >>> 17;
    x ^= x << 5;
    x >>>= 0;
    this.seed = x;
    return x / 4294967296;
  }
}

/** What one interactor's rustle remembers between frames. */
export interface Rustle {
  /** Meters moved through plants since the last burst. */
  travelled: number;
  /** True while it stood in plants at the last frame. */
  inside: boolean;
  x: number;
  z: number;
  /** False until the first frame placed it. */
  placed: boolean;
}

export function createRustle(): Rustle {
  return { travelled: 0, inside: false, x: 0, z: 0, placed: false };
}

/**
 * Moves an interactor's rustle to (`x`, `z`); true when a burst is due: every `meters` it moves
 * through plants at `minSpeed` or faster, the first one soon after it enters them.
 */
export function rustleStep(
  rustle: Rustle,
  x: number,
  z: number,
  inPlants: boolean,
  speed: number,
  minSpeed: number,
  meters: number,
): boolean {
  const moved = rustle.placed ? Math.hypot(x - rustle.x, z - rustle.z) : 0;
  rustle.x = x;
  rustle.z = z;
  rustle.placed = true;
  const entering = inPlants && !rustle.inside;
  rustle.inside = inPlants;
  if (!inPlants || speed < minSpeed) {
    rustle.travelled = 0;
    return false;
  }
  // A long jump (a teleport, a respawn) is not a run through plants.
  if (moved > meters * 4) return false;
  rustle.travelled += entering ? meters * 0.7 : moved;
  if (rustle.travelled < meters) return false;
  rustle.travelled -= meters;
  return true;
}
