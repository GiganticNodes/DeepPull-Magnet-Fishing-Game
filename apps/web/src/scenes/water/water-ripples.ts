/**
 * The ripple rings on the water (presentation only, never game state): rings that spread once
 * (a stroke of the swimmer, the magnet going in, a duck setting off) and rings that stay
 * (the jetty posts, the reeds standing in the water, a duck at rest, the swimmer treading,
 * the foot of the waterfall), packed for the water shader as `vec4(x, z, age or seed,
 * strength)`: a positive strength is a spreading ring of that age, a negative one a ring that
 * stays, its seed setting its phase. Rain rings are drawn by the shader itself
 * (`rainCoverage`). Pure: no engine.
 */

/** How long a spreading ring lives, in seconds. */
export const RING_SECONDS = 3.2;
/** How fast it spreads, in meters per second (the shader uses the same). */
export const RING_SPEED = 0.55;
/** Spreading rings kept at once; the oldest go first. */
export const RING_CAPACITY = 48;
/** Rings farther than this from the camera are left out, in meters. */
export const RIPPLE_REACH = 70;

/** One ring that spreads from where something stirred the water. */
interface Burst {
  x: number;
  z: number;
  born: number;
  strength: number;
}

/** One ring that stays this frame. */
interface Standing {
  x: number;
  z: number;
  seed: number;
  strength: number;
}

/** A candidate for the shader's few slots, with its distance to the camera. */
interface Candidate {
  distance: number;
  x: number;
  z: number;
  third: number;
  strength: number;
}

/**
 * The rings of one view. The frame loop adds the rings that stay each frame (`hold`), spawns
 * spreading ones as things happen (`spawn`), and packs the nearest into the shader's uniform.
 */
export class RipplePool {
  private readonly bursts: Burst[] = [];
  private readonly standing: Standing[] = [];
  private readonly candidates: Candidate[] = [];

  /** A ring that spreads from `(x, z)` from `time` (seconds) on. */
  spawn(x: number, z: number, time: number, strength: number): void {
    if (this.bursts.length >= RING_CAPACITY) this.bursts.shift();
    this.bursts.push({ x, z, born: time, strength });
  }

  /** A ring that stays at `(x, z)` this frame. `seed` keeps its phase apart from its neighbors. */
  hold(x: number, z: number, strength: number, seed: number): void {
    this.standing.push({ x, z, seed, strength });
  }

  /** Forgets the rings that stay: call at the start of every frame, before `hold`. */
  beginFrame(): void {
    this.standing.length = 0;
  }

  /** Spreading rings alive now. */
  liveBursts(time: number): number {
    return this.bursts.filter((burst) => time - burst.born < RING_SECONDS).length;
  }

  /**
   * Writes the nearest rings around the camera into `out` (four numbers each, up to `slots`)
   * and zeroes the rest. Returns how many were written.
   */
  pack(cameraX: number, cameraZ: number, time: number, out: Float32Array, slots: number): number {
    // Spreading rings that died are dropped from the front (they were added in time order).
    while (this.bursts.length > 0 && time - (this.bursts[0]?.born ?? time) >= RING_SECONDS) {
      this.bursts.shift();
    }
    const list = this.candidates;
    list.length = 0;
    for (const burst of this.bursts) {
      const distance = Math.hypot(burst.x - cameraX, burst.z - cameraZ);
      if (distance > RIPPLE_REACH) continue;
      // Spreading rings come first at equal distance: they are the events the eye looks for.
      list.push({
        distance: distance * 0.8,
        x: burst.x,
        z: burst.z,
        third: Math.max(0, time - burst.born),
        strength: burst.strength,
      });
    }
    for (const ring of this.standing) {
      const distance = Math.hypot(ring.x - cameraX, ring.z - cameraZ);
      if (distance > RIPPLE_REACH) continue;
      list.push({ distance, x: ring.x, z: ring.z, third: ring.seed, strength: -ring.strength });
    }
    list.sort((a, b) => a.distance - b.distance);
    const count = Math.min(slots, list.length, Math.floor(out.length / 4));
    for (let index = 0; index < count; index += 1) {
      const ring = list[index];
      if (ring === undefined) continue;
      out[index * 4] = ring.x;
      out[index * 4 + 1] = ring.z;
      out[index * 4 + 2] = ring.third;
      out[index * 4 + 3] = ring.strength;
    }
    out.fill(0, count * 4);
    return count;
  }
}

// The rules of what stirs the water.

/**
 * The share of the rain cells that drop a ring, at a rain strength of 0 to 1 (a drizzle still
 * dots the water, a downpour covers it): the shader's coverage uniform.
 */
export function rainCoverage(strength: number): number {
  const s = Math.min(1, Math.max(0, strength));
  return s <= 0 ? 0 : 0.25 + 0.75 * s;
}

/** How strongly the swimmer's body stirs the water: a ring that stays while it treads. */
export const SWIMMER_STILL_STRENGTH = 0.55;
/** The strength of the ring of each stroke or step through the water. */
export const SWIMMER_STROKE_STRENGTH = 0.9;
/** The ring of going in, scaled by how hard (`splash`, 0 to 1). */
export function entryStrength(splash: number): number {
  return 1 + 1.5 * Math.min(1, Math.max(0, splash));
}

/** A post or a stem standing in the water: a small ring that stays. */
export const POST_STRENGTH = 0.32;
export const REED_STRENGTH = 0.22;
/** An animal on the water: resting it rings softly, swimming it leaves spreading rings. */
export const ANIMAL_STILL_STRENGTH = 0.4;
export const ANIMAL_WAKE_STRENGTH = 0.55;
/** Seconds between the rings of a swimming animal. */
export const ANIMAL_WAKE_SECONDS = 0.7;
/** An animal faster than this, in meters per second, leaves a wake. */
export const ANIMAL_WAKE_SPEED = 0.15;
/** The foot of the waterfall churns the pool. */
export const WATERFALL_STRENGTH = 1.6;

/**
 * Evenly spaced points along the edges of a rectangle (`corners`, in order), every `step`
 * meters, corners included: where the posts of a jetty stand along its sides.
 */
export function pointsAlongOutline(
  corners: readonly (readonly [number, number])[],
  step: number,
): [number, number][] {
  const points: [number, number][] = [];
  for (let index = 0; index < corners.length; index += 1) {
    const a = corners[index];
    const b = corners[(index + 1) % corners.length];
    if (a === undefined || b === undefined) continue;
    const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const parts = Math.max(1, Math.round(length / step));
    for (let part = 0; part < parts; part += 1) {
      const t = part / parts;
      points.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
    }
  }
  return points;
}

// Rings that stay where things stand in the water, by source (a location's posts and reeds).

/** Numbers per standing emitter: x, z, strength, seed. */
export const EMITTER_STRIDE = 4;

const EMITTERS = new Map<string, Float32Array>();

/**
 * Sets the standing rings of one source (`EMITTER_STRIDE` numbers each), replacing what it held.
 * Returns the function that takes them out again, which does nothing once the source holds
 * other emitters.
 */
export function setRippleEmitters(id: string, emitters: Float32Array): () => void {
  EMITTERS.set(id, emitters);
  return () => {
    if (EMITTERS.get(id) === emitters) EMITTERS.delete(id);
  };
}

/** Every source's standing rings now. */
export function rippleEmitters(): Iterable<Float32Array> {
  return EMITTERS.values();
}

/** Holds the standing emitters within `reach` of the camera in `pool` for this frame. */
export function holdEmitters(
  pool: RipplePool,
  cameraX: number,
  cameraZ: number,
  reach: number,
): void {
  for (const list of EMITTERS.values()) {
    for (let at = 0; at + EMITTER_STRIDE <= list.length; at += EMITTER_STRIDE) {
      const x = list[at] ?? 0;
      const z = list[at + 1] ?? 0;
      if (Math.abs(x - cameraX) > reach || Math.abs(z - cameraZ) > reach) continue;
      pool.hold(x, z, list[at + 2] ?? 0, list[at + 3] ?? 0);
    }
  }
}
