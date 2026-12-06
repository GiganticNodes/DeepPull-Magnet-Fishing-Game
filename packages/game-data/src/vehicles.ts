import {
  forClass,
  forLevel,
  type CargoLevel,
  type PerClass,
  type PerLevel,
  type ToolClass,
} from './types.ts';

export interface Vehicle {
  /** The vehicle class equals the class of the tool it carries. */
  readonly vehicleClass: ToolClass;
  readonly name: string;
  readonly toolName: string;
  /** Coin price; buying it grants the level 1 magnet and a full tank (PRD 8.2). */
  readonly price: number;
  /** Tank size in fuel units; a full tank costs one coin per unit (PRD 8.3). */
  readonly tankUnits: number;
  readonly fuelPerKm: number;
  /** Fee charged by `towToTown` (PRD 8.3). */
  readonly towFee: number;
}

export const VEHICLES: PerClass<Vehicle> = [
  {
    vehicleClass: 1,
    name: 'Starter car',
    toolName: 'Rope magnet',
    price: 0,
    tankUnits: 0,
    fuelPerKm: 0,
    towFee: 0,
  },
  {
    vehicleClass: 2,
    name: 'Pickup',
    toolName: 'Winch magnet',
    price: 1_100,
    tankUnits: 200,
    fuelPerKm: 10,
    towFee: 150,
  },
  {
    vehicleClass: 3,
    name: 'Heavy truck',
    toolName: 'Large winch magnet',
    price: 2_500,
    tankUnits: 600,
    fuelPerKm: 30,
    towFee: 450,
  },
  {
    vehicleClass: 4,
    name: 'Crane truck',
    toolName: 'Electromagnet',
    price: 7_600,
    tankUnits: 1_600,
    fuelPerKm: 80,
    towFee: 1_200,
  },
];

/** Cargo capacity in grams per vehicle class and cargo level (PRD 9.4). */
export const CARGO_CAPACITY_GRAMS: PerClass<PerLevel<number>> = [
  [15_000, 22_000, 30_000],
  [150_000, 225_000, 300_000],
  [600_000, 900_000, 1_200_000],
  [2_000_000, 3_000_000, 4_000_000],
];

/** Coin price of each cargo level (PRD 9.4). Level 1 is included with the vehicle. */
export const CARGO_LEVEL_PRICES: PerClass<PerLevel<number>> = [
  [0, 60, 140],
  [0, 600, 1_200],
  [0, 2_000, 4_000],
  [0, 5_000, 9_000],
];

export function vehicleByClass(vehicleClass: ToolClass): Vehicle {
  return forClass(VEHICLES, vehicleClass);
}

export function cargoCapacityGrams(vehicleClass: ToolClass, level: CargoLevel): number {
  return forLevel(forClass(CARGO_CAPACITY_GRAMS, vehicleClass), level);
}
