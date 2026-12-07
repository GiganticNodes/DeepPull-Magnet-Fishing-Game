import type { LocationId, ToolClass } from '@deeppull/game-data';

import { areaAt, tripLength, type Place } from '../world-layout.ts';
import { tripShare, type Trip, type WorldArea, type WorldMode } from '../world-sync.ts';
import {
  departurePose,
  nearestRouteMeters,
  onGround,
  parkingPose,
  routePlacement,
  type GroundPose,
} from './route.ts';
import { DRIVE_METERS_PER_SECOND, wheelbase, type VehicleShape } from './vehicle-specs.ts';

/**
 * The vehicle's side of a trip (open world plan ruling 2), as a pure state machine. The chain
 * stays the source of truth: the phase follows the world store, which follows the profile, and
 * a departure the map started. Nothing here sends a transaction or decides an arrival on its
 * own; the vehicle only reports that it reached the destination area, and the world shows the
 * arrival once the chain time has passed `arrivalTime` too.
 *
 * - `parked`: no trip. The vehicle stands at its place, or the player drives it there.
 * - `waiting`: `travel` (or `towToTown`) is on its way. The vehicle waits at the start of the
 *   route and cannot move.
 * - `driving`: the trip is mined. The player drives, or "Drive for me" follows the road.
 * - `towing`: the tow truck pulls the vehicle home at the pace of the chain.
 */

/** A trip the map has asked the chain for, before the world shows it. */
export interface Departure {
  /** Tells one departure from the next, so that a late answer cannot settle a newer one. */
  readonly id: number;
  readonly from: LocationId;
  readonly to: LocationId;
  /** The vehicle that sets off: in Town the player may pick another one than last time. */
  readonly vehicleClass: ToolClass;
  /** True for `towToTown`. */
  readonly tow: boolean;
}

export type DrivePhase =
  | { readonly kind: 'parked'; readonly location: LocationId }
  | { readonly kind: 'waiting'; readonly departure: Departure }
  | { readonly kind: 'driving'; readonly trip: Trip }
  | { readonly kind: 'towing'; readonly trip: Trip };

/**
 * The phase from what the world shows and the departure under way. A trip always wins: the
 * vehicle never leaves before the world shows the mined trip, and it never waits once it does.
 * A departure counts only while the world still shows the player where it started.
 */
export function drivePhase(
  area: WorldArea,
  trip: Trip | undefined,
  departure: Departure | undefined,
): DrivePhase {
  if (trip !== undefined) return { kind: trip.tow ? 'towing' : 'driving', trip };
  // The world shows the road only during a trip; without one, Town is the safe place.
  const location: LocationId = area === 'road' ? 0 : area;
  if (departure?.from === location) return { kind: 'waiting', departure };
  return { kind: 'parked', location };
}

/**
 * A name for a phase that changes when the vehicle must be placed again: another place,
 * another departure, or another route. A trip that only becomes `reached` keeps its name.
 */
export function phaseKey(phase: DrivePhase): string {
  switch (phase.kind) {
    case 'parked':
      return `parked:${phase.location}`;
    case 'waiting':
      return `waiting:${phase.departure.id}`;
    case 'driving':
    case 'towing': {
      const { from, to, tow, arrivalTime } = phase.trip;
      return `${phase.kind}:${from}:${to}:${tow}:${arrivalTime}`;
    }
  }
}

/** What happens to the vehicle when the phase changes. */
export type Placement =
  | { readonly kind: 'keep' }
  /** Back where it stood before the departure: the `travel` failed. */
  | { readonly kind: 'restore' }
  | { readonly kind: 'place'; readonly pose: GroundPose };

function sameRoute(departure: Departure, trip: Trip): boolean {
  return departure.from === trip.from && departure.to === trip.to && departure.tow === trip.tow;
}

/**
 * Where the chain time puts the vehicle of a trip nobody saw start (a reload mid trip): the
 * share of the route the chain time covers (`tripPose` of `world-sync.ts`), on the ground.
 */
export function resumePlacement(trip: Trip, chainNow: number, shape: VehicleShape): GroundPose {
  const meters = tripShare(trip, chainNow) * tripLength(trip.from, trip.to);
  return routePlacement(trip.from, trip.to, meters, wheelbase(shape));
}

/** Room between the back of the tow truck and the front of the vehicle: the wheel lift. */
const TOW_HITCH_METERS = 0.9;

/** Meters between the middles of the tow truck and the vehicle it pulls. */
export function towGap(towed: VehicleShape, truck: VehicleShape): number {
  return (towed.length + truck.length) / 2 + TOW_HITCH_METERS;
}

/**
 * How far into a tow the vehicle and the tow truck are: the share the chain time covers, so a
 * tow moves at the pace the chain sets for it. The pair stops with the truck at the end.
 */
export function towMeters(
  trip: Trip,
  chainNow: number,
  towed: VehicleShape,
  truck: VehicleShape,
): { readonly towed: number; readonly truck: number } {
  const length = tripLength(trip.from, trip.to);
  const gap = towGap(towed, truck);
  const meters = Math.max(0, Math.min(tripShare(trip, chainNow) * length, length - gap));
  return { towed: meters, truck: meters + gap };
}

/** How far the wheel lift raises the front of a towed vehicle, in radians. */
export const TOW_LIFT_PITCH = 0.06;

/** Where the towed vehicle stands: behind the tow truck, its front raised. */
export function towedPlacement(
  trip: Trip,
  chainNow: number,
  towed: VehicleShape,
  truck: VehicleShape,
): GroundPose {
  const placement = routePlacement(
    trip.from,
    trip.to,
    towMeters(trip, chainNow, towed, truck).towed,
    wheelbase(towed),
  );
  return { ...placement, pitch: placement.pitch + TOW_LIFT_PITCH };
}

/** Where the tow truck stands: in front of the vehicle while a tow is on its way or under way. */
export function towTruckPlacement(
  phase: DrivePhase,
  chainNow: number,
  towed: VehicleShape,
  truck: VehicleShape,
): GroundPose | undefined {
  if (phase.kind === 'waiting' && phase.departure.tow) {
    const { from, to } = phase.departure;
    return routePlacement(from, to, towGap(towed, truck), wheelbase(truck));
  }
  if (phase.kind !== 'towing') return undefined;
  const { from, to } = phase.trip;
  const meters = towMeters(phase.trip, chainNow, towed, truck).truck;
  return routePlacement(from, to, meters, wheelbase(truck));
}

function departurePlacement(departure: Departure): GroundPose {
  return onGround(departurePose(departure.from, departure.to, departure.tow));
}

/**
 * What to do with the vehicle when the phase changes (ruling 2):
 *
 * - into `waiting`: wait at the start of the route;
 * - from `waiting` into the trip it asked for: stay, the trip starts where the vehicle waits;
 * - into a trip nobody saw start (a reload, another tab): the place the chain time says;
 * - from `waiting` back to `parked` at the same place: the `travel` failed, back where it was;
 * - from a trip into `parked` at its destination with the player driving by hand: stay, the
 *   vehicle rolls on where it is (bug 140: put on the landing at rest, a fast arrival stopped
 *   dead there, as if it hit an invisible wall);
 * - from `parked` into `parked` at another place with the player driving by hand: stay, the
 *   chain's arrival of a trip sent as the player set off (ADR 0018) finds it on the road;
 * - into `parked` otherwise: the parking place of the location (an arrival, a first look).
 *
 * @param previous The phase before, or undefined at the first look.
 * @param shape The vehicle, for its wheelbase on a slope and the tow gap.
 * @param truck The tow truck.
 * @param handDriven True when the player drives the vehicle by hand and stays at the wheel.
 */
export function placementFor(
  previous: DrivePhase | undefined,
  next: DrivePhase,
  chainNow: number,
  shape: VehicleShape,
  truck: VehicleShape,
  handDriven = false,
): Placement {
  if (previous !== undefined && phaseKey(previous) === phaseKey(next)) return { kind: 'keep' };
  switch (next.kind) {
    case 'waiting':
      return { kind: 'place', pose: departurePlacement(next.departure) };
    case 'parked':
      if (previous?.kind === 'waiting' && previous.departure.from === next.location) {
        return { kind: 'restore' };
      }
      if (handDriven && previous?.kind === 'driving' && previous.trip.to === next.location) {
        return { kind: 'keep' };
      }
      // A trip the departure trigger sent while the player drives arrives on the way: the world
      // moves to the destination's place, and the vehicle drives on where it is (ADR 0018).
      if (handDriven && previous?.kind === 'parked') return { kind: 'keep' };
      return { kind: 'place', pose: onGround(parkingPose(next.location)) };
    case 'driving':
    case 'towing':
      if (previous?.kind === 'waiting' && sameRoute(previous.departure, next.trip)) {
        return { kind: 'keep' };
      }
      return {
        kind: 'place',
        pose:
          next.kind === 'towing'
            ? towedPlacement(next.trip, chainNow, shape, truck)
            : resumePlacement(next.trip, chainNow, shape),
      };
  }
}

/** How the body of the vehicle moves in a phase. */
export type BodyMode =
  /** Kinematic and still: parked, or waiting at the start of the route. */
  | 'hold'
  /** Dynamic, on the ray cast vehicle controller, steered by the player. */
  | 'drive'
  /** Kinematic, following the road at the normal pace ("Drive for me"). */
  | 'follow'
  /** Kinematic, pulled by the tow truck at the pace of the chain. */
  | 'tow';

/**
 * How the vehicle moves. While `travel` is pending it holds still whatever the player presses.
 * Without a trip the player may still drive around the place, when at the wheel.
 */
export function bodyModeOf(phase: DrivePhase, mode: WorldMode, autoDrive: boolean): BodyMode {
  switch (phase.kind) {
    case 'parked':
      return mode === 'driving' ? 'drive' : 'hold';
    case 'waiting':
      return 'hold';
    case 'towing':
      return 'tow';
    case 'driving':
      return autoDrive ? 'follow' : 'drive';
  }
}

/** True when the chase camera follows the vehicle: at the wheel, or waiting to set off. */
export function cameraFollows(phase: DrivePhase, mode: WorldMode): boolean {
  return mode === 'driving' || phase.kind !== 'parked';
}

/**
 * True when the vehicle has just reached the destination area of its trip: the moment to call
 * `reachDestination()`. Only the area counts, whichever way the vehicle took to get there.
 */
export function reachesDestination(phase: DrivePhase, place: Place): boolean {
  if (phase.kind !== 'driving' && phase.kind !== 'towing') return false;
  return !phase.trip.reached && areaAt(place.x, place.z) === phase.trip.to;
}

/** Where "Drive for me" took over: meters into the trip, and when, in seconds. */
export interface FollowAnchor {
  readonly meters: number;
  readonly at: number;
}

/** How far into the trip "Drive for me" has come by `now` (seconds), at the normal pace. */
export function followerMeters(anchor: FollowAnchor, now: number, length: number): number {
  const meters = anchor.meters + Math.max(0, now - anchor.at) * DRIVE_METERS_PER_SECOND;
  return Math.min(length, Math.max(0, meters));
}

/** Seconds a drive takes at the normal pace. */
export function driveSeconds(from: LocationId, to: LocationId): number {
  return tripLength(from, to) / DRIVE_METERS_PER_SECOND;
}

/**
 * Where "Back on the road" puts the vehicle: on the route at the point nearest to it during a
 * trip, at the start of the route while waiting, and at the parking place otherwise.
 */
export function rescuePlacement(
  phase: DrivePhase,
  place: Place,
  chainNow: number,
  shape: VehicleShape,
  truck: VehicleShape,
): GroundPose {
  switch (phase.kind) {
    case 'parked':
      return onGround(parkingPose(phase.location));
    case 'waiting':
      return departurePlacement(phase.departure);
    case 'towing':
      return towedPlacement(phase.trip, chainNow, shape, truck);
    case 'driving': {
      const { from, to } = phase.trip;
      return routePlacement(from, to, nearestRouteMeters(from, to, place), wheelbase(shape));
    }
  }
}
