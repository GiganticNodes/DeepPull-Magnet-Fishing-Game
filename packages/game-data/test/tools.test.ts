import { describe, expect, it } from 'vitest';

import {
  CABLE_LEVEL_PRICES,
  CABLE_REACH_CELLS,
  CARGO_CAPACITY_GRAMS,
  CARGO_LEVEL_PRICES,
  CAST_CYCLE_TARGET_SECONDS,
  CLASS_VALUE_MULTIPLIER,
  MAGNET_CAPACITY_GRAMS,
  MAGNET_LEVEL_PRICES,
  MIN_CAST_INTERVAL_SECONDS,
  STRAIN_ALMOST_FACTOR,
  STRAIN_HEAVY_FACTOR,
  VEHICLES,
  cargoCapacityGrams,
  magnetCapacityGrams,
  minTool,
} from '../src/index.ts';

describe('magnets', () => {
  it('matches the capacities of PRD 8.2 in grams', () => {
    expect(MAGNET_CAPACITY_GRAMS).toEqual([
      [2_000, 3_500, 5_000],
      [10_000, 17_000, 25_000],
      [45_000, 70_000, 100_000],
      [400_000, 900_000, 1_500_000],
    ]);
  });

  it('reads one capacity by class and level', () => {
    expect(magnetCapacityGrams(1, 1)).toBe(2_000);
    expect(magnetCapacityGrams(2, 3)).toBe(25_000);
    expect(magnetCapacityGrams(4, 3)).toBe(1_500_000);
  });

  it('finds the smallest tool that lifts a weight', () => {
    expect(minTool(2_000)).toEqual({ toolClass: 1, level: 1 });
    expect(minTool(2_001)).toEqual({ toolClass: 1, level: 2 });
    expect(minTool(5_001)).toEqual({ toolClass: 2, level: 1 });
    expect(minTool(1_500_000)).toEqual({ toolClass: 4, level: 3 });
  });

  it('finds no tool for a weight above the crane level 3 capacity', () => {
    expect(minTool(1_500_001)).toBeUndefined();
  });

  it('keeps the on chain minimum interval at 8 s for every class (ADR 0020)', () => {
    expect(MIN_CAST_INTERVAL_SECONDS).toEqual([8, 8, 8, 8]);
  });

  it('targets a 20 s cast cycle for every class, above the minimum interval (ADR 0020)', () => {
    expect(CAST_CYCLE_TARGET_SECONDS).toEqual([20, 20, 20, 20]);
    for (const [index, interval] of MIN_CAST_INTERVAL_SECONDS.entries()) {
      expect(interval).toBeLessThan(CAST_CYCLE_TARGET_SECONDS[index] ?? 0);
    }
  });

  it('prices magnet levels as in PRD 9.2, level 1 being included', () => {
    expect(MAGNET_LEVEL_PRICES).toEqual([
      [0, 250, 600],
      [0, 2_000, 3_200],
      [0, 7_000, 8_000],
      [0, 15_000, 22_000],
    ]);
  });

  it('prices cable levels 2 and 3 at 900 and 3,500 (ADR 0017)', () => {
    expect(CABLE_LEVEL_PRICES).toEqual([0, 900, 3_500]);
  });

  it('reaches 3, 5, and 16 cells per cable level (ADR 0016)', () => {
    expect(CABLE_REACH_CELLS).toEqual([3, 5, 16]);
  });

  it('multiplies item values by 1, 2.5, 6, 14 per class', () => {
    expect(CLASS_VALUE_MULTIPLIER).toEqual([1, 2.5, 6, 14]);
  });

  it('reports strain as Almost up to 2 times and Heavy up to 8 times the capacity', () => {
    expect([STRAIN_ALMOST_FACTOR, STRAIN_HEAVY_FACTOR]).toEqual([2, 8]);
  });
});

describe('vehicles', () => {
  it('matches the vehicle and fuel tables of PRD 8.3 and 9.2', () => {
    expect(
      VEHICLES.map((vehicle) => [
        vehicle.vehicleClass,
        vehicle.name,
        vehicle.price,
        vehicle.tankUnits,
        vehicle.fuelPerKm,
        vehicle.towFee,
      ]),
    ).toEqual([
      [1, 'Starter car', 0, 0, 0, 0],
      [2, 'Pickup', 4_500, 200, 10, 450],
      [3, 'Heavy truck', 8_000, 600, 30, 1_350],
      [4, 'Crane truck', 19_000, 1_600, 80, 3_600],
    ]);
  });

  it('matches the cargo capacities of PRD 9.4 in grams', () => {
    expect(CARGO_CAPACITY_GRAMS).toEqual([
      [15_000, 22_000, 30_000],
      [150_000, 225_000, 300_000],
      [600_000, 900_000, 1_200_000],
      [2_000_000, 3_000_000, 4_000_000],
    ]);
  });

  it('reads one cargo capacity by vehicle class and level', () => {
    expect(cargoCapacityGrams(1, 1)).toBe(15_000);
    expect(cargoCapacityGrams(3, 2)).toBe(900_000);
    expect(cargoCapacityGrams(4, 3)).toBe(4_000_000);
  });

  it('prices cargo levels as in PRD 9.4, level 1 being included', () => {
    expect(CARGO_LEVEL_PRICES).toEqual([
      [0, 180, 420],
      [0, 1_800, 3_600],
      [0, 6_000, 12_000],
      [0, 15_000, 27_000],
    ]);
  });
});
