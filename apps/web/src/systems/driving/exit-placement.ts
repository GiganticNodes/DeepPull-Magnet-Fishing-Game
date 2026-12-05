import { STEP_METERS } from '../locations/location-data.ts';
import type { Pose } from '../world-layout.ts';
import { WALK_CLEARANCE, clearOfBody, toWorld, type CabLayout } from './boarding.ts';

/**
 * Where the player stands after getting out of the vehicle, the way GTA does it: beside the
 * driver's door of the vehicle as it stands now, on whatever surface is there (the road, a
 * bridge deck, a slope, a town slab), never a far jump. When the driver's side is blocked (a
 * railing, a wall, a trunk, the water, a drop off the edge of a deck), the passenger's side is
 * tried, then behind the vehicle, then in front of it. A vehicle standing in water with no dry
 * way out lets the player out into the water, where it wades or swims (`swim-step.ts`), in the
 * same order; the roof is the last resort.
 *
 * Pure: the physics world answers through an `ExitProbe` (`exit-probe.ts` asks Rapier), so the
 * rules are tested without one. Presentation only: the chain never sees where the player stands.
 */

/** The surface under a point, as the probe found it. */
export interface ExitGround {
  /** Height of the surface, in meters. */
  readonly y: number;
  /** True for water, or for ground the water covers (a lakebed, a creek bed). */
  readonly wet: boolean;
}

/** What the physics world says about a spot. */
export interface ExitProbe {
  /**
   * The walkable surface under `(x, z)`, from a ray cast down from `top`: the first collider the
   * walk meets (ground, deck, slab, railing, trunk), never the vehicle itself. Undefined over
   * nothing within reach.
   */
  ground(x: number, z: number, top: number): ExitGround | undefined;
  /** The top of the vehicle's own body under `(x, z)`, from a ray cast down from `top`. */
  vehicleTop(x: number, z: number, top: number): number | undefined;
  /** True when a standing player with its feet at `(x, y, z)` would overlap a solid. */
  blocked(x: number, y: number, z: number): boolean;
  /**
   * True when the straight segment from `from` to `to` meets a solid (a railing, a truss, a
   * wall, a trunk), the vehicle left out.
   */
  crosses(from: Point3, to: Point3): boolean;
}

/** A point in the world, meters. */
export interface Point3 {
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

/** The vehicle as it stands now: its chassis position, heading, and how upright it is. */
export interface ExitVehicle extends Pose {
  readonly y: number;
  /** Height of the vehicle's up axis: 1 upright, below 0 on its roof. */
  readonly upright: number;
}

/** Which way out was taken. */
export type ExitSide = 'driver' | 'passenger' | 'behind' | 'front' | 'roof';

/** Where the player stands up, facing the way the vehicle faces. */
export interface ExitSpot extends Pose {
  readonly y: number;
  readonly side: ExitSide;
  /** True when the player gets out into the water (no dry way out); `y` is then its bed. */
  readonly inWater?: true;
}

/**
 * The ray for the ground under the vehicle starts this far above the chassis origin (which sits
 * about at the wheels' contact): over the road, under the beams of a truss bridge or a canopy.
 */
export const REFERENCE_RISE_METERS = 1;
/** The way out is checked for solids at these heights above its ground: knees and chest. */
export const PASSAGE_HEIGHTS: readonly number[] = [0.5, 1.4];
/** The surface along the way out is sampled this often, in meters. */
export const PROBE_STEP_METERS = 0.25;
/**
 * The steepest slope the walk climbs (the character controller's limit in `PlayerRig`), in
 * radians.
 */
export const MAX_SLOPE = (50 * Math.PI) / 180;
/**
 * The largest change of height between two samples of the way out: a step the walk takes on its
 * own plus the slope it climbs over one sample. A railing, a wall, or the edge of a deck is more.
 */
export const MAX_SAMPLE_RISE = STEP_METERS + PROBE_STEP_METERS * Math.tan(MAX_SLOPE);
/**
 * Each sample's ray starts this far above the sample before it: a surface higher than a walkable
 * rise reads as a jump (the ray starts inside a solid or lands on its top), and the beams of a
 * truss or a canopy overhead are never taken for the ground.
 */
const SAMPLE_RAY_RISE = MAX_SAMPLE_RISE + 0.1;
/** The roof of a body the probe does not find (it always should) is taken this high. */
const ROOF_FALLBACK_METERS = 1.5;
/** The roof ray starts this far above the chassis: over the tallest cab. */
const ROOF_RISE_METERS = 8;

/** Why a way out was refused, and where along it (meters, world), for the development trace. */
export interface ExitRefusal {
  readonly side: ExitSide;
  readonly wet: boolean;
  readonly reason: 'no ground' | 'step' | 'water' | 'solid across' | 'no room';
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

/** A way out in the vehicle's frame (x to its left, z forward). */
interface Candidate {
  readonly side: Exclude<ExitSide, 'roof'>;
  readonly x: number;
  readonly z: number;
}

/**
 * The ways out in order, in the vehicle's frame. On its roof the vehicle's left lies on the
 * right of its heading, so the driver's door (left hand drive, +x) is on the other side.
 */
export function exitCandidates(layout: CabLayout, upright: number): readonly Candidate[] {
  const driverSide = upright < 0 ? -1 : 1;
  const end = layout.halfLength + WALK_CLEARANCE;
  // At the door, clear of the body: the walk never starts inside the vehicle's hull.
  const door = clearOfBody(layout, layout.stand);
  return [
    { side: 'driver', x: driverSide * door.x, z: door.z },
    { side: 'passenger', x: -driverSide * door.x, z: door.z },
    { side: 'behind', x: 0, z: -end },
    { side: 'front', x: 0, z: end },
  ];
}

/**
 * The surface at a way out, or undefined when the way there is not walkable: from under the
 * middle of the vehicle out to the spot, every sample has ground, no two neighbors differ by
 * more than `MAX_SAMPLE_RISE` (a step up onto a railing, a wall, or a trunk, the edge of a
 * deck, a steep drop), no solid stands across the way at knee or chest height (a railing, the
 * truss of a narrow bridge), nothing beyond the body is water, and the player fits at the spot.
 * With `wet`, water beyond the body is allowed too, and so is any drop down into it: the player
 * gets out into the water.
 */
function tryCandidate(
  layout: CabLayout,
  vehicle: ExitVehicle,
  candidate: Candidate,
  reference: number,
  probe: ExitProbe,
  wet = false,
  refusals?: ExitRefusal[],
): number | undefined {
  const refuse = (reason: ExitRefusal['reason'], at: Point3): void => {
    refusals?.push({ side: candidate.side, wet, reason, x: at.x, y: at.y, z: at.z });
  };
  const length = Math.hypot(candidate.x, candidate.z);
  const samples = Math.max(1, Math.ceil(length / PROBE_STEP_METERS));
  let previous: Point3 = { x: vehicle.x, y: reference, z: vehicle.z };
  for (let index = 1; index <= samples; index += 1) {
    const share = index / samples;
    const localX = candidate.x * share;
    const localZ = candidate.z * share;
    const at = toWorld(vehicle, localX, localZ);
    const ground = probe.ground(at.x, at.z, previous.y + SAMPLE_RAY_RISE);
    if (ground === undefined) {
      refuse('no ground', { x: at.x, y: previous.y, z: at.z });
      return undefined;
    }
    const next: Point3 = { x: at.x, y: ground.y, z: at.z };
    const intoWater = wet && ground.wet && ground.y < previous.y;
    if (!intoWater && Math.abs(ground.y - previous.y) > MAX_SAMPLE_RISE) {
      refuse('step', next);
      return undefined;
    }
    const beyondBody = Math.abs(localX) > layout.halfWidth || Math.abs(localZ) > layout.halfLength;
    if (beyondBody && ground.wet && !wet) {
      refuse('water', next);
      return undefined;
    }
    for (const height of PASSAGE_HEIGHTS) {
      const from = { x: previous.x, y: previous.y + height, z: previous.z };
      if (probe.crosses(from, { x: next.x, y: next.y + height, z: next.z })) {
        refuse('solid across', { x: next.x, y: next.y + height, z: next.z });
        return undefined;
      }
    }
    previous = next;
  }
  if (probe.blocked(previous.x, previous.y, previous.z)) {
    refuse('no room', previous);
    return undefined;
  }
  return previous.y;
}

/**
 * Where the player stands up after getting out of `vehicle` (see the module comment). The ways
 * refused on the way, and why, go into `refusals` when it is given (the development trace).
 */
export function placeExit(
  layout: CabLayout,
  vehicle: ExitVehicle,
  probe: ExitProbe,
  refusals?: ExitRefusal[],
): ExitSpot {
  // The ground under the vehicle: the road or the deck it stands on, the vehicle left out.
  const under = probe.ground(vehicle.x, vehicle.z, vehicle.y + REFERENCE_RISE_METERS);
  const reference = under?.y ?? vehicle.y;
  const candidates = exitCandidates(layout, vehicle.upright);
  for (const candidate of candidates) {
    const y = tryCandidate(layout, vehicle, candidate, reference, probe, false, refusals);
    if (y === undefined) continue;
    const at = toWorld(vehicle, candidate.x, candidate.z);
    return { x: at.x, y, z: at.z, heading: vehicle.heading, side: candidate.side };
  }
  // No dry way out: into the water beside the vehicle (stalled in a lake, a creek, a river).
  for (const candidate of candidates) {
    const y = tryCandidate(layout, vehicle, candidate, reference, probe, true, refusals);
    if (y === undefined) continue;
    const at = toWorld(vehicle, candidate.x, candidate.z);
    return { x: at.x, y, z: at.z, heading: vehicle.heading, side: candidate.side, inWater: true };
  }
  // Every side is closed: out through the window onto the roof, never somewhere far.
  const roof = probe.vehicleTop(vehicle.x, vehicle.z, vehicle.y + ROOF_RISE_METERS);
  return {
    x: vehicle.x,
    y: roof ?? vehicle.y + ROOF_FALLBACK_METERS,
    z: vehicle.z,
    heading: vehicle.heading,
    side: 'roof',
  };
}

/**
 * Where the player stands up once the exit sequence is over: the spot `placeExit` found as it
 * began (`spot`, the vehicle then at `then`), carried along with the vehicle as it stands now
 * (`now`: it may have rolled a little), at the end of the figure's walk (`end`, in the vehicle's
 * frame, with the figure's heading there), so the player stands where the figure stopped.
 */
export function exitArrival(
  spot: ExitSpot,
  then: ExitVehicle,
  now: ExitVehicle,
  end: { readonly x: number; readonly z: number; readonly heading: number },
): ExitSpot {
  const local = spot.side === 'roof' ? { x: 0, z: 0, heading: 0 } : end;
  const at = toWorld(now, local.x, local.z);
  const arrival = {
    x: at.x,
    y: spot.y + now.y - then.y,
    z: at.z,
    heading: now.heading + local.heading,
    side: spot.side,
  };
  return spot.inWater === true ? { ...arrival, inWater: true } : arrival;
}
