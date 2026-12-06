import type { GroundPose } from './route.ts';

/**
 * Where a vehicle that fell through the ground goes back (bug 109): onto the last ground it
 * stood on firmly, near where it fell, instead of to its parking place in Town, which read as a
 * teleport back to the start. The parking place (or the route, during a trip) stays the last
 * resort: when nothing was noted yet, or when the vehicle falls again right after it was put
 * back, so a spot that keeps failing never traps it in a loop. Pure; presentation only.
 */

/** A pose is noted at most this often, in seconds. */
export const GROUND_NOTE_SECONDS = 0.25;
/** A fall this soon after being put back on noted ground goes to the last resort, seconds. */
export const REFALL_SECONDS = 4;
/** Firm ground is about level: the slope of the body at most this (rise over run). */
export const FIRM_SLOPE = 0.2;
/** Firm ground keeps the body upright: the up axis's height at least this. */
export const FIRM_UPRIGHT = 0.9;
/** The vehicle goes back this far over the noted pose, so no wheel starts inside the ground. */
export const RECOVERY_LIFT_METERS = 0.15;

/** What a step of the vehicle tells about its ground. */
export interface GroundReading {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly heading: number;
  /** Every wheel touches the ground. */
  readonly allWheelsDown: boolean;
  /** The body's slope along its length (`slopeOfRotation`). */
  readonly slope: number;
  /** The height of the body's up axis (`uprightOfRotation`). */
  readonly upright: number;
  /** The water stands over the body's origin there (a ford, a lake's shallows). */
  readonly inWater: boolean;
}

/** The last firm ground of a vehicle, and when it was put back on it. */
export interface GroundMemory {
  pose: GroundPose | undefined;
  notedAt: number;
  recoveredAt: number;
}

export function createGroundMemory(): GroundMemory {
  return { pose: undefined, notedAt: -Infinity, recoveredAt: -Infinity };
}

/** True when a reading is ground the vehicle may be put back on. */
export function isFirmGround(reading: GroundReading): boolean {
  return (
    reading.allWheelsDown &&
    !reading.inWater &&
    Math.abs(reading.slope) <= FIRM_SLOPE &&
    reading.upright >= FIRM_UPRIGHT
  );
}

/** Notes the ground under the vehicle when it is firm, at most every `GROUND_NOTE_SECONDS`. */
export function noteGround(memory: GroundMemory, reading: GroundReading, now: number): void {
  if (now - memory.notedAt < GROUND_NOTE_SECONDS || !isFirmGround(reading)) return;
  memory.pose = { x: reading.x, y: reading.y, z: reading.z, heading: reading.heading, pitch: 0 };
  memory.notedAt = now;
}

/**
 * Where a vehicle that fell goes: the last firm ground it stood on, lifted a little, or
 * `lastResort()` when none was noted or it fell again within `REFALL_SECONDS` of being put back
 * on noted ground (the memory is then cleared, so the next fall starts fresh).
 */
export function fallRecovery(
  memory: GroundMemory,
  now: number,
  lastResort: () => GroundPose,
): GroundPose {
  const pose = memory.pose;
  if (pose === undefined || now - memory.recoveredAt < REFALL_SECONDS) {
    memory.pose = undefined;
    memory.recoveredAt = -Infinity;
    return lastResort();
  }
  memory.recoveredAt = now;
  return { ...pose, y: pose.y + RECOVERY_LIFT_METERS };
}

/**
 * Forgets the noted ground: the vehicle was just placed (a trip, a rescue, a recovery), so the
 * ground it fell from earlier may lie far away. When it was put back on noted ground, that time
 * is kept, so a fall right after it still goes to the last resort.
 */
export function forgetGround(memory: GroundMemory): void {
  memory.pose = undefined;
  memory.notedAt = -Infinity;
}

/**
 * How far the vehicle may stand from the terrain's height and still be set down on it, meters:
 * the give of the suspension and the drawn terrain's cells.
 */
export const STAND_IN_METERS = 0.25;

/**
 * The height a vehicle that stops stands level at. On the terrain it is set down on it. Where
 * the real ground lies elsewhere (a channel's embankment, a river bed, a location's quay) it
 * keeps its own height: setting it down on the terrain's height there put it inside the bank
 * or over the water, and it fell through to its parking place (bug 109).
 *
 * @param chassisY The height of the vehicle's origin, which rests on the ground.
 * @param terrainY The terrain's height under it (`groundHeight`).
 */
export function restingHeight(chassisY: number, terrainY: number): number {
  return Math.abs(chassisY - terrainY) <= STAND_IN_METERS ? terrainY : chassisY;
}
