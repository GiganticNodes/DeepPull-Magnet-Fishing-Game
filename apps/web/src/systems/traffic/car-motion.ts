import { carWheelbase, rearAxle, type TrafficCarSpec } from './car-models.ts';

/**
 * How an ambient car moves over the ground (presentation only): a bicycle model, the rear axle
 * following the car's heading while the steered front wheels turn it. Pure.
 */

/** Largest angle of the front wheels, radians. */
export const MAX_STEER = 0.6;

/** What the motion reads and writes of a car. */
export interface CarMotion {
  readonly spec: TrafficCarSpec;
  x: number;
  z: number;
  /** Yaw in radians; heading 0 faces +Z. */
  heading: number;
  /** Speed along the heading, m/s; negative while reversing. */
  speed: number;
  /** Angle of the front wheels, radians, positive to the left. */
  steer: number;
  /** How far the wheels have rolled, radians. */
  spin: number;
}

/** An angle in (-PI, PI]. */
export function wrapAngle(angle: number): number {
  let value = angle;
  while (value > Math.PI) value -= Math.PI * 2;
  while (value <= -Math.PI) value += Math.PI * 2;
  return value;
}

/**
 * Moves a car by its speed and steering for `dt` seconds: the rear axle follows its heading and
 * the heading turns by the steering.
 */
export function moveCar(car: CarMotion, dt: number): void {
  const { spec } = car;
  const rear = rearAxle(spec);
  const rx = car.x + Math.sin(car.heading) * rear;
  const rz = car.z + Math.cos(car.heading) * rear;
  const heading = car.heading + ((car.speed * Math.tan(car.steer)) / carWheelbase(spec)) * dt;
  const middle = car.heading + (heading - car.heading) / 2;
  const nrx = rx + Math.sin(middle) * car.speed * dt;
  const nrz = rz + Math.cos(middle) * car.speed * dt;
  car.heading = wrapAngle(heading);
  car.x = nrx - Math.sin(car.heading) * rear;
  car.z = nrz - Math.cos(car.heading) * rear;
  car.spin += (car.speed * dt) / spec.wheelRadius;
}
