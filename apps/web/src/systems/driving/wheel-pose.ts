import type { WheelPlacement } from './vehicle-specs.ts';

/**
 * How each drawn wheel of a vehicle stands, rolls, and steers: from Rapier's vehicle controller
 * while the player drives, or rolled by the distance covered with the springs at rest otherwise.
 * Pure; the entities apply it to the instanced placeholder wheels or to the model's wheel nodes.
 */

/** What the vehicle controller knows about its wheels (Rapier's controller has this shape). */
export interface WheelSource {
  wheelSuspensionLength(index: number): number | null;
  wheelSteering(index: number): number | null;
  wheelRotation(index: number): number | null;
}

/** One wheel's pose relative to the place it was modeled at. */
export interface WheelPose {
  /** How far the hub rises above its modeled height, in meters (negative: it drops). */
  lift: number;
  /** Angle about the vehicle's up axis, radians, positive to the left. */
  steering: number;
  /** Angle about the axle, radians, positive rolling forward. */
  roll: number;
}

/**
 * The pose of wheel `index`. The model's hubs stand at the spring length the vehicle rests on
 * (`resting`); a longer spring drops the wheel, a shorter one lifts it.
 *
 * @param resting Spring length with the vehicle at rest, 0 for a vehicle without springs.
 * @param spin How far the wheels have rolled, in radians, when there is no controller.
 */
export function wheelPose(
  index: number,
  resting: number,
  source: WheelSource | undefined,
  spin: number,
  out: WheelPose,
): WheelPose {
  const length = source?.wheelSuspensionLength(index) ?? resting;
  out.lift = resting - length;
  out.steering = source?.wheelSteering(index) ?? 0;
  out.roll = source?.wheelRotation(index) ?? spin;
  return out;
}

/** A wheel node of a model, at its modeled place in the vehicle's space. */
export interface WheelNodePlace {
  readonly x: number;
  readonly z: number;
}

/** A node farther than this from every wheel of the vehicle's spec belongs to no wheel. */
export const WHEEL_MATCH_METERS = 0.3;

/**
 * Which controller wheel each node of a model is: the index of the nearest placement within
 * `WHEEL_MATCH_METERS`, or undefined. Each placement takes at most one node, the nearest.
 */
export function matchWheelNodes(
  nodes: readonly WheelNodePlace[],
  placements: readonly WheelPlacement[],
): (number | undefined)[] {
  const best = placements.map(() => ({ node: -1, distance: Infinity }));
  nodes.forEach((node, nodeIndex) => {
    placements.forEach((wheel, wheelIndex) => {
      const distance = Math.hypot(node.x - wheel.x, node.z - wheel.z);
      const slot = best[wheelIndex];
      if (slot !== undefined && distance <= WHEEL_MATCH_METERS && distance < slot.distance) {
        slot.node = nodeIndex;
        slot.distance = distance;
      }
    });
  });
  const matched: (number | undefined)[] = nodes.map(() => undefined);
  best.forEach((slot, wheelIndex) => {
    if (slot.node >= 0) matched[slot.node] = wheelIndex;
  });
  return matched;
}
