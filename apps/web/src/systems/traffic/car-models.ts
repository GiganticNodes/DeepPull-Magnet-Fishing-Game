import type { ModelSlotId } from '../../assets/manifest.ts';
import type { VehicleShape } from '../driving/vehicle-specs.ts';

/**
 * The cars of the ambient traffic: only the three ambient vehicle models (C-141 sedan, C-142
 * delivery van, C-143 city car). The starter car, pickup, heavy truck, crane truck, and tow truck
 * are the player's own vehicles and upgrades and never drive as traffic. Sizes come from the
 * shipped GLBs (wheel nodes, body bounds) and the asset reports; the model's +Z is its front.
 */

/** The model slots traffic may use, and nothing else. */
export const TRAFFIC_MODELS = [
  'ambient-car-1',
  'ambient-car-2',
  'ambient-car-3',
] as const satisfies readonly ModelSlotId[];

export type TrafficModelId = (typeof TRAFFIC_MODELS)[number];

/** A lamp pair of a car, in its frame (meters): `x` either side of the middle. */
export interface LampPair {
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

export interface TrafficCarSpec extends VehicleShape {
  readonly slot: TrafficModelId;
  /** Half the width of the body without mirrors, the collider's and the lane checks' width. */
  readonly halfWidth: number;
  /** Half the length, bumper to bumper. */
  readonly halfLength: number;
  /** Height of the collision box's bottom above the ground and its height. */
  readonly clearance: number;
  readonly boxHeight: number;
  /** Mass in kilograms, for the push of a crash. */
  readonly mass: number;
  readonly headlamps: LampPair;
  readonly taillamps: LampPair;
}

export const TRAFFIC_CAR_SPECS: Readonly<Record<TrafficModelId, TrafficCarSpec>> = {
  // C-141: the light blue-grey sedan, 4.54 m.
  'ambient-car-1': {
    slot: 'ambient-car-1',
    width: 2.19,
    height: 1.78,
    length: 4.54,
    wheelRadius: 0.382,
    wheelWidth: 0.24,
    track: 1.529,
    axles: [1.39, -1.314],
    steeredAxles: 1,
    halfWidth: 0.92,
    halfLength: 2.27,
    clearance: 0.22,
    boxHeight: 1.35,
    mass: 1_150,
    headlamps: { x: 0.66, y: 0.76, z: 2.16 },
    taillamps: { x: 0.7, y: 0.9, z: -2.22 },
  },
  // C-142: the cream panel delivery van, 5.15 m, with crates on its roof rack.
  'ambient-car-2': {
    slot: 'ambient-car-2',
    width: 3.04,
    height: 3.84,
    length: 5.15,
    wheelRadius: 0.479,
    wheelWidth: 0.3,
    track: 2.25,
    axles: [1.448, -1.521],
    steeredAxles: 1,
    halfWidth: 1.32,
    halfLength: 2.57,
    clearance: 0.3,
    boxHeight: 2.6,
    mass: 1_750,
    headlamps: { x: 0.88, y: 1.3, z: 2.5 },
    taillamps: { x: 1.05, y: 1.15, z: -2.55 },
  },
  // C-143: the mint 1960s bubble city car, 3.58 m.
  'ambient-car-3': {
    slot: 'ambient-car-3',
    width: 2.02,
    height: 2.11,
    length: 3.58,
    wheelRadius: 0.375,
    wheelWidth: 0.2,
    track: 1.527,
    axles: [1.06, -0.947],
    steeredAxles: 1,
    halfWidth: 0.95,
    halfLength: 1.79,
    clearance: 0.24,
    boxHeight: 1.6,
    mass: 700,
    headlamps: { x: 0.62, y: 0.95, z: 1.7 },
    taillamps: { x: 0.68, y: 0.85, z: -1.72 },
  },
};

/** Distance between the axles. */
export function carWheelbase(spec: TrafficCarSpec): number {
  return (spec.axles[0] ?? 0) - (spec.axles[spec.axles.length - 1] ?? 0);
}

/** Where the rear axle lies along the car (negative: behind the middle). */
export function rearAxle(spec: TrafficCarSpec): number {
  return spec.axles[spec.axles.length - 1] ?? 0;
}

/**
 * The model of each car of the pool, by its index: sedans and city cars more often than vans,
 * mixed so neighbors differ.
 */
const POOL_ORDER: readonly TrafficModelId[] = [
  'ambient-car-1',
  'ambient-car-3',
  'ambient-car-2',
  'ambient-car-1',
  'ambient-car-3',
  'ambient-car-1',
  'ambient-car-2',
  'ambient-car-3',
];

export function poolModel(index: number): TrafficModelId {
  return POOL_ORDER[index % POOL_ORDER.length] ?? 'ambient-car-1';
}
