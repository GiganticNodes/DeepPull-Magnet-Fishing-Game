/**
 * The vehicle's side of an animal hit (presentation and driving physics only, off chain): the
 * animals' frame loop (`entities/animals/Animals.tsx`) queues the change of the vehicle's
 * velocity a hit caused (`animal-knock.ts`, the momentum the animal took, or the push back of a
 * heavy animal that braced), and the driven vehicle's next physics step applies it with the
 * crash feedback of agent 94 (`entities/vehicles/crash-reaction.ts`): a shake and lurch of the
 * chase camera, and for a hard hit a jolt of the body and tires knocked into a slide. While the
 * vehicle leans on a braced animal, the frame loop also names the way into it, and the physics
 * step takes away whatever of the vehicle's real velocity still points that way (the frame
 * loop's own reading of the speed is a step old, so it never sizes that change itself). One
 * vehicle exists; written by the frame loop, read once by the physics step. No allocation.
 */

export interface AnimalHitFeed {
  /** True while a change of velocity waits for the next physics step. */
  pending: boolean;
  /** The change of the vehicle's ground velocity, m/s, summed over the hits since. */
  dvX: number;
  dvZ: number;
  /** True while a braced animal holds the vehicle: no velocity along (`braceX`, `braceZ`). */
  brace: boolean;
  /** Unit direction from the vehicle into the braced animal, on the ground plane. */
  braceX: number;
  braceZ: number;
}

export const animalHitFeed: AnimalHitFeed = {
  pending: false,
  dvX: 0,
  dvZ: 0,
  brace: false,
  braceX: 0,
  braceZ: 0,
};

/** Queues a change of the vehicle's velocity (m/s) for the next physics step. */
export function queueAnimalHit(dvX: number, dvZ: number): void {
  if (!Number.isFinite(dvX) || !Number.isFinite(dvZ)) return;
  const feed = animalHitFeed;
  if (!feed.pending) {
    feed.dvX = 0;
    feed.dvZ = 0;
  }
  feed.pending = true;
  feed.dvX += dvX;
  feed.dvZ += dvZ;
}

/**
 * A braced animal stands against the vehicle along the unit direction (`nx`, `nz`), from the
 * vehicle into it: the next physics step lets the vehicle move no further that way.
 */
export function queueAnimalBrace(nx: number, nz: number): void {
  const length = Math.hypot(nx, nz);
  if (!(length > 1e-6)) return;
  const feed = animalHitFeed;
  feed.brace = true;
  feed.braceX = nx / length;
  feed.braceZ = nz / length;
}

/**
 * The queued change and brace, now forgotten (read its fields before the next queue), or
 * undefined when nothing was queued.
 */
export function takeAnimalHit(): Readonly<AnimalHitFeed> | undefined {
  const feed = animalHitFeed;
  if (!feed.pending && !feed.brace) return undefined;
  if (!feed.pending) {
    feed.dvX = 0;
    feed.dvZ = 0;
  }
  feed.pending = false;
  return feed;
}

/** Ends a brace once it was applied (call after reading the feed of `takeAnimalHit`). */
export function endAnimalBrace(): void {
  animalHitFeed.brace = false;
}

/**
 * The velocity (`x`, `z`) with the change of the feed applied and, under a brace, its part
 * into the braced animal taken away. Writes into `out`.
 */
export function heldVelocity(
  feed: Readonly<AnimalHitFeed>,
  x: number,
  z: number,
  out: { x: number; z: number },
): { x: number; z: number } {
  let vx = x + feed.dvX;
  let vz = z + feed.dvZ;
  if (feed.brace) {
    const into = vx * feed.braceX + vz * feed.braceZ;
    if (into > 0) {
      vx -= feed.braceX * into;
      vz -= feed.braceZ * into;
    }
  }
  out.x = vx;
  out.z = vz;
  return out;
}

/** A change of speed smaller than this, m/s, is not felt in the cabin. */
export const FELT_SPEED_CHANGE = 0.05;

/**
 * How hard the chase camera shakes for a hit that changed the vehicle's speed by `dv` m/s, 0 to
 * 1: a dog at speed is a clear thump, a braced buffalo nearly a full crash, a chicken nothing.
 */
export function animalHitShake(dv: number): number {
  if (!(dv >= FELT_SPEED_CHANGE)) return 0;
  return Math.min(1, 0.12 + 0.3 * Math.sqrt(dv));
}
