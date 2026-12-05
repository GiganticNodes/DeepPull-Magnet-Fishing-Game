import type { TrafficModelId } from './car-models.ts';

/**
 * Where the people sit in each ambient car (presentation only): the driver's seated hip joint,
 * the steering wheel the driver's hands hold, and the roof over the driver's head, in the car's
 * frame (meters, +Z the car's front, +X its left, +Y up, the ground at 0). Every ambient model
 * is left hand drive, like the player's vehicles and the keep right traffic: the steering wheel
 * and the driver sit on +X, the front passenger mirrors the driver on -X.
 *
 * The numbers come from the asset sources (`_pipeline/ambient_cars_v2.py`, `seats()`): design
 * units times each model's scale (sedan 4.5 m over 471, van 5 m over 480, city car 3.4 m over
 * 481), design (x, y, z) mapping to (x, z, -y) in the GLB. The steering ring is centered at
 * design (44, dash y + 18, dash z + 10) with radius 13; a front seat's cushion top is at
 * `base + 12` and its back's front face at `y + 12`. The hip sits about 0.1 m over the cushion
 * and 0.15 m in front of the seat back. `car-seats.test.ts` checks every point against the
 * shipped GLB: the cushion under the hip, the roof over the head, the rim of the wheel.
 */

export interface SeatPoint {
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

/** The steering wheel: its rim's center and radius. Its plane faces the driver (normal -Z). */
export interface SteeringWheel extends SeatPoint {
  readonly radius: number;
}

export interface CarSeats {
  /** The driver's hip joint, seated. */
  readonly driver: SeatPoint;
  readonly wheel: SteeringWheel;
  /** The underside of the roof (or the windshield's top) over the seated heads. */
  readonly roof: number;
}

export const CAR_SEATS: Readonly<Record<TrafficModelId, CarSeats>> = {
  // C-141 sedan: cushion top 0.841 m, seat back's face at z 0.315, the roof 1.63 m over the head.
  'ambient-car-1': {
    driver: { x: 0.42, y: 0.915, z: 0.44 },
    wheel: { x: 0.42, y: 1.366, z: 0.688, radius: 0.124 },
    roof: 1.63,
  },
  // C-142 delivery van: a high cab, cushion top 1.271 m, seat back's face at z 1.302, the wheel
  // high and flat in front of it like a bus's.
  'ambient-car-2': {
    driver: { x: 0.521, y: 1.365, z: 1.47 },
    wheel: { x: 0.458, y: 2.01, z: 1.719, radius: 0.135 },
    roof: 2.69,
  },
  // C-143 city car: cushion top 0.975 m, seat back's face at z 0.113, under the canvas top.
  'ambient-car-3': {
    driver: { x: 0.318, y: 1.07, z: 0.26 },
    wheel: { x: 0.311, y: 1.499, z: 0.629, radius: 0.092 },
    roof: 2.03,
  },
};

/** The occupied seats of a car: the driver at the wheel, or the front passenger beside. */
export type SeatRole = 'driver' | 'passenger';

/** The seated hip of a role in a car: the passenger mirrors the driver across the middle. */
export function seatOf(seats: CarSeats, role: SeatRole): SeatPoint {
  const { driver } = seats;
  return role === 'driver' ? driver : { x: -driver.x, y: driver.y, z: driver.z };
}

/**
 * Where a hand holds the rim, from the top: a quarter to three, the hands level with the hub.
 * The ambient cars' wheels stand high for their seats, so the higher ten to two would lift the
 * arms of a short driver over the shoulders.
 */
export const GRIP_ANGLE_RADIANS = Math.PI / 2;

/** The points of the rim the hands hold, in the car's frame: the left hand (+X) first. */
export function wheelGrips(wheel: SteeringWheel): readonly [SeatPoint, SeatPoint] {
  const across = wheel.radius * Math.sin(GRIP_ANGLE_RADIANS);
  const up = wheel.radius * Math.cos(GRIP_ANGLE_RADIANS);
  return [
    { x: wheel.x + across, y: wheel.y + up, z: wheel.z },
    { x: wheel.x - across, y: wheel.y + up, z: wheel.z },
  ];
}
