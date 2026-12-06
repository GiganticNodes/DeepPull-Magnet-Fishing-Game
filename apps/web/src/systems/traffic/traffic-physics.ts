import { CRASH_MIN_SPEED, crashSeverity } from '../driving/crash.ts';
import type { TrafficCarSpec } from './car-models.ts';

/**
 * How an ambient car sits on the ground and answers a ram (presentation only). A driving car is
 * kinematic: it rests on its four wheels, pitched and rolled by the ground under them. When the
 * player's vehicle is about to hit it harder than a nudge (`CRASH_MIN_SPEED` of the vehicle's
 * own crash model, `systems/driving/crash.ts`), it turns into a dynamic body for a short while,
 * so Rapier pushes both by the two masses with the bounce of a car to car hit (`car-impact.ts`),
 * and it settles with crash damping. Pure.
 */

/** Damping of a car knocked loose: it slides, rocks, and comes to rest within a few seconds. */
export const CRASH_LINEAR_DAMPING = 0.9;
export const CRASH_ANGULAR_DAMPING = 1.6;
/** A knocked car is settled below these speeds (m/s, rad/s) after this many seconds. */
export const SETTLE_SPEED = 0.4;
export const SETTLE_SPIN = 0.4;
export const SETTLE_AFTER_SECONDS = 1.5;
/** A knocked car is taken back by its driver after this long at most, in seconds. */
export const CRASH_MAX_SECONDS = 8;
/** A ram is foreseen this many physics steps ahead, so the car is loose before the contact. */
const RAM_LOOKAHEAD_STEPS = 2;
/** And within this margin around both boxes, in meters. */
const RAM_MARGIN_METERS = 0.12;
/** The bounce of a car to car hit at walking pace and at speed, and how fast it fades (m/s). */
export const RESTITUTION_SLOW = 0.42;
export const RESTITUTION_FAST = 0.1;
const RESTITUTION_FADE = 4.5;

/** A box on the ground: its middle, its yaw (heading 0 faces +Z), and its half sizes. */
export interface GroundBox {
  x: number;
  z: number;
  heading: number;
  halfWidth: number;
  halfLength: number;
}

/** Where a car rests: height of its origin, pitch (nose down positive) and roll (left up). */
export interface RestPose {
  y: number;
  pitch: number;
  roll: number;
}

/**
 * The pose of a car on the ground from the heights under its four wheels (`height(x, z)`):
 * the origin at their mean, pitched along the wheelbase and rolled across the track.
 */
export function restPose(
  spec: TrafficCarSpec,
  x: number,
  z: number,
  heading: number,
  height: (x: number, z: number) => number,
  out: RestPose,
): RestPose {
  const fx = Math.sin(heading);
  const fz = Math.cos(heading);
  // The left of the car: (cos h, -sin h).
  const lx = Math.cos(heading);
  const lz = -Math.sin(heading);
  const front = spec.axles[0] ?? 0;
  const rear = spec.axles[spec.axles.length - 1] ?? 0;
  const half = spec.track / 2;
  const fl = height(x + fx * front + lx * half, z + fz * front + lz * half);
  const fr = height(x + fx * front - lx * half, z + fz * front - lz * half);
  const rl = height(x + fx * rear + lx * half, z + fz * rear + lz * half);
  const rr = height(x + fx * rear - lx * half, z + fz * rear - lz * half);
  out.y = (fl + fr + rl + rr) / 4;
  out.pitch = -Math.atan2((fl + fr) / 2 - (rl + rr) / 2, front - rear);
  out.roll = Math.atan2((fl + rl) / 2 - (fr + rr) / 2, spec.track);
  return out;
}

/** Corners of a box, written into `out` as x, z pairs. */
function corners(box: GroundBox, margin: number, out: Float64Array): Float64Array {
  const fx = Math.sin(box.heading);
  const fz = Math.cos(box.heading);
  const lx = Math.cos(box.heading);
  const lz = -Math.sin(box.heading);
  const a = box.halfLength + margin;
  const b = box.halfWidth + margin;
  let index = 0;
  for (const along of [a, -a]) {
    for (const across of [b, -b]) {
      out[index] = box.x + fx * along + lx * across;
      out[index + 1] = box.z + fz * along + lz * across;
      index += 2;
    }
  }
  return out;
}

const CORNERS_A = new Float64Array(8);
const CORNERS_B = new Float64Array(8);

/** True when the projections of both corner sets on an axis overlap. */
function overlapOn(ax: number, az: number): boolean {
  let minA = Infinity;
  let maxA = -Infinity;
  let minB = Infinity;
  let maxB = -Infinity;
  for (let index = 0; index < 8; index += 2) {
    const a = (CORNERS_A[index] ?? 0) * ax + (CORNERS_A[index + 1] ?? 0) * az;
    const b = (CORNERS_B[index] ?? 0) * ax + (CORNERS_B[index + 1] ?? 0) * az;
    minA = Math.min(minA, a);
    maxA = Math.max(maxA, a);
    minB = Math.min(minB, b);
    maxB = Math.max(maxB, b);
  }
  return maxA >= minB && maxB >= minA;
}

/** True when two boxes on the ground overlap, each grown by `margin` (separating axes). */
export function boxesOverlap(a: GroundBox, b: GroundBox, margin = 0): boolean {
  corners(a, margin, CORNERS_A);
  corners(b, margin, CORNERS_B);
  return (
    overlapOn(Math.sin(a.heading), Math.cos(a.heading)) &&
    overlapOn(Math.cos(a.heading), -Math.sin(a.heading)) &&
    overlapOn(Math.sin(b.heading), Math.cos(b.heading)) &&
    overlapOn(Math.cos(b.heading), -Math.sin(b.heading))
  );
}

/** A box and its ground velocity. */
export interface MovingBox extends GroundBox {
  vx: number;
  vz: number;
}

const AHEAD: GroundBox = { x: 0, z: 0, heading: 0, halfWidth: 0, halfLength: 0 };

/**
 * How fast the player's vehicle is about to ram a car, in m/s along the line between their
 * middles (0 for no ram): the boxes meet within `RAM_LOOKAHEAD_STEPS` steps of `step` seconds at
 * their relative velocity, and the vehicle closes in faster than `CRASH_MIN_SPEED`.
 */
export function ramClosing(vehicle: MovingBox, car: MovingBox, step: number): number {
  const rvx = vehicle.vx - car.vx;
  const rvz = vehicle.vz - car.vz;
  const dx = car.x - vehicle.x;
  const dz = car.z - vehicle.z;
  const distance = Math.hypot(dx, dz);
  if (distance < 1e-6) return 0;
  const closing = (rvx * dx + rvz * dz) / distance;
  if (closing < CRASH_MIN_SPEED) return 0;
  const reach = vehicle.halfLength + car.halfLength + Math.hypot(rvx, rvz) * step * 3 + 1;
  if (distance > reach) return 0;
  AHEAD.x = vehicle.x + rvx * step * RAM_LOOKAHEAD_STEPS;
  AHEAD.z = vehicle.z + rvz * step * RAM_LOOKAHEAD_STEPS;
  AHEAD.heading = vehicle.heading;
  AHEAD.halfWidth = vehicle.halfWidth;
  AHEAD.halfLength = vehicle.halfLength;
  if (!boxesOverlap(AHEAD, car, RAM_MARGIN_METERS)) return 0;
  return closing;
}

/**
 * How hard the player's vehicle is about to ram a car, as the severity of the vehicle's crash
 * model (0 for no ram, `ramClosing`).
 */
export function ramSeverity(vehicle: MovingBox, car: MovingBox, step: number): number {
  return crashSeverity(ramClosing(vehicle, car, step));
}

/**
 * The bounce of two cars that meet at `closing` m/s (the coefficient of restitution): the
 * crumple zones soak up nearly all of a fast hit, while a parking lot knock springs back. Crash
 * reconstruction data put it near 0.4 at walking pace and near 0.1 from about 40 km/h up.
 */
export function impactRestitution(closing: number): number {
  const speed = Math.max(0, closing);
  return (
    RESTITUTION_FAST + (RESTITUTION_SLOW - RESTITUTION_FAST) * Math.exp(-speed / RESTITUTION_FADE)
  );
}

/** True when a knocked car has come to rest, or has been loose long enough. */
export function settled(speed: number, spin: number, loose: number): boolean {
  if (loose >= CRASH_MAX_SECONDS) return true;
  return loose >= SETTLE_AFTER_SECONDS && speed < SETTLE_SPEED && spin < SETTLE_SPIN;
}
