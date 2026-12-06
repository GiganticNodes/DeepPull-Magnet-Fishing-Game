import { areaAt, roadEdgeDistance, tripLength } from '../world-layout.ts';
import { tripShare, type Trip } from '../world-sync.ts';
import { nearestRouteMeters } from './route.ts';

/**
 * Where the vehicle is, written by the physics step without React and read a few times per
 * second by the screens (the pattern of `screens/debug/world-counters.ts`). Public facts only.
 * Other systems may read it too: the on foot player finds the vehicle here.
 */
export interface VehicleTelemetry {
  /** False while no vehicle is in the world (no WebGL, or the world is still loading). */
  present: boolean;
  x: number;
  y: number;
  z: number;
  heading: number;
  /** Forward speed, m/s; negative while reversing. */
  speed: number;
  /** Height of the vehicle's up axis: 1 upright, below 0 on its roof. */
  upright: number;
  /** Top speed of the vehicle on asphalt, m/s: the scale of the speedometer. */
  topSpeed: number;
  /** The gear to show: `R`, `1` to `6`, or empty while the vehicle stands with nobody driving. */
  gear: string;
  /** At the wheel: the engine's force on all wheels together this step, newtons (0 otherwise). */
  engineForce: number;
  /** At the wheel: the engine's revs as a share of the gear's end, 0 to 1 (0 otherwise). */
  revs: number;
  /** The climb along the nose: the sine of the angle the vehicle points up (negative downhill). */
  slope: number;
  /**
   * At the wheel: the largest share of a tire's grip used by the drive and the bend this step,
   * about 0 to 1 (past 1 the tire slides). 0 otherwise.
   */
  tireGrip: number;
}

/** The one vehicle of the world. */
export const vehicleTelemetry: VehicleTelemetry = {
  present: false,
  x: 0,
  y: 0,
  z: 0,
  heading: 0,
  speed: 0,
  upright: 1,
  topSpeed: 0,
  gear: '',
  engineForce: 0,
  revs: 0,
  slope: 0,
  tireGrip: 0,
};

/** A vehicle farther than this from any road surface, outside the places, is lost. */
export const OFF_ROAD_METERS = 12;
/** A vehicle whose up axis leans past this is on its side or its roof. */
const TIPPED_UPRIGHT = 0.5;

/** What the travel progress shows. */
export interface TripReadout {
  /** Length of the trip in meters, 0 before the world shows one. */
  readonly total: number;
  /** Meters covered. */
  readonly covered: number;
  /** True when "Back on the road" should be offered: the vehicle is lost or tipped over. */
  readonly rescue: boolean;
  /** True when a vehicle is in the world, so that its controls mean something. */
  readonly present: boolean;
}

export const NO_TRIP_READOUT: TripReadout = { total: 0, covered: 0, rescue: false, present: false };

/**
 * The progress of a trip. With a vehicle in the world it is where the vehicle is along the
 * route (nothing left once it reached the destination area); without one, the share the
 * chain time covers, which is all the chain knows.
 */
export function tripReadout(
  trip: Trip | undefined,
  telemetry: VehicleTelemetry,
  chainNow: number,
): TripReadout {
  if (trip === undefined) return { ...NO_TRIP_READOUT, present: telemetry.present };
  const total = tripLength(trip.from, trip.to);
  if (!telemetry.present || trip.tow) {
    return {
      total,
      covered: tripShare(trip, chainNow) * total,
      rescue: false,
      present: telemetry.present,
    };
  }
  const covered = trip.reached ? total : nearestRouteMeters(trip.from, trip.to, telemetry);
  const lost =
    areaAt(telemetry.x, telemetry.z) === undefined &&
    roadEdgeDistance(telemetry.x, telemetry.z) > OFF_ROAD_METERS;
  return { total, covered, rescue: lost || telemetry.upright < TIPPED_UPRIGHT, present: true };
}
