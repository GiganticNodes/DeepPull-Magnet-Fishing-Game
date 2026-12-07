import {
  BOMB_KIT_PRICE,
  BOMB_KIT_SKU,
  CABLE_LEVEL_PRICES,
  CARGO_LEVEL_PRICES,
  DETECTOR_LEVELS,
  MAGNET_LEVEL_PRICES,
  cableSku,
  cargoCapacityGrams,
  cargoSku,
  detectorSku,
  magnetCapacityGrams,
  magnetSku,
  vehicleByClass,
  vehicleSku,
} from '@deeppull/game-data';
import { describe, expect, it } from 'vitest';

import {
  gearOf,
  magnetLabel,
  nextCable,
  nextCargo,
  nextDetector,
  nextMagnet,
  nextText,
  nextVehicle,
  ownedMagnetLabel,
  reachLabel,
  scanWindowLabel,
  type GearProfile,
} from './gear.ts';

/** A fresh player: the starter car, its rope magnet, the hand rope, nothing else. */
const STARTER: GearProfile = {
  vehicleClass: 1,
  magnetLevel: [1, 0, 0, 0],
  cargoLevel: [1, 0, 0, 0],
  cableLevel: 1,
  detectorLevel: 0,
  bombKit: false,
};

describe('labels', () => {
  it('names a magnet with its level', () => {
    expect(magnetLabel(1, 2)).toBe('Rope magnet L2');
    expect(magnetLabel(4, 3)).toBe('Electromagnet L3');
  });

  it('names the owned magnet of a class, or only the tool when it is not owned', () => {
    const profile = { magnetLevel: [2, 1, 0, 0] };
    expect(ownedMagnetLabel(profile, 1)).toBe('Rope magnet L2');
    expect(ownedMagnetLabel(profile, 2)).toBe('Winch magnet L1');
    expect(ownedMagnetLabel(profile, 3)).toBe('Large winch magnet');
  });

  it('writes the reach in cells and meters', () => {
    expect(reachLabel(3)).toBe('3 cells, 9 m');
    expect(reachLabel(16)).toBe('16 cells, 48 m');
  });

  it('writes the scan window of a detector', () => {
    expect(scanWindowLabel(DETECTOR_LEVELS[0])).toBe('3 x 3');
    expect(scanWindowLabel(DETECTOR_LEVELS[2])).toBe('5 x 5');
  });
});

describe('next upgrade prices', () => {
  it('prices the next magnet level and stops at level 3', () => {
    expect(nextMagnet(1, 1)).toEqual({
      kind: 'buy',
      sku: magnetSku(1, 2),
      name: 'Rope magnet level 2',
      price: MAGNET_LEVEL_PRICES[0][1],
    });
    expect(nextMagnet(3, 2)).toMatchObject({ kind: 'buy', price: MAGNET_LEVEL_PRICES[2][2] });
    expect(nextMagnet(2, 3)).toEqual({ kind: 'max' });
  });

  it('prices the next cable and cargo level', () => {
    expect(nextCable(1)).toMatchObject({ sku: cableSku(2), price: CABLE_LEVEL_PRICES[1] });
    expect(nextCable(2)).toMatchObject({ sku: cableSku(3), price: CABLE_LEVEL_PRICES[2] });
    expect(nextCable(3)).toEqual({ kind: 'max' });
    expect(nextCargo(2, 1)).toMatchObject({ sku: cargoSku(2, 2), price: CARGO_LEVEL_PRICES[1][1] });
    expect(nextCargo(4, 3)).toEqual({ kind: 'max' });
  });

  it('prices the first detector when none is owned, then each next one', () => {
    expect(nextDetector(0)).toMatchObject({
      sku: detectorSku(1),
      name: DETECTOR_LEVELS[0].name,
      price: DETECTOR_LEVELS[0].price,
    });
    expect(nextDetector(2)).toMatchObject({ price: DETECTOR_LEVELS[2].price });
    expect(nextDetector(3)).toEqual({ kind: 'max' });
  });

  it('offers the vehicle right above the largest one owned', () => {
    expect(nextVehicle(STARTER)).toMatchObject({
      sku: vehicleSku(2),
      name: vehicleByClass(2).name,
      price: vehicleByClass(2).price,
    });
    expect(nextVehicle({ magnetLevel: [3, 2, 1, 0] })).toMatchObject({ sku: vehicleSku(4) });
    expect(nextVehicle({ magnetLevel: [3, 3, 3, 1] })).toEqual({ kind: 'max' });
  });
});

describe('nextText', () => {
  it('writes the next price in coins, or Max past the last level', () => {
    expect(nextText({ kind: 'buy', sku: 1, name: 'Pickup', price: 12_500 })).toEqual({
      value: 'Next 12,500',
      unit: 'coins',
    });
    expect(nextText({ kind: 'max' })).toEqual({ value: 'Max', unit: undefined });
  });
});

describe('gearOf', () => {
  it('summarizes a fresh player', () => {
    const gear = gearOf(STARTER);
    expect(gear.vehicles).toEqual([{ vehicleClass: 1, name: 'Starter car', inUse: true }]);
    expect(gear.magnets).toEqual([
      {
        toolClass: 1,
        level: 1,
        label: 'Rope magnet L1',
        capacityGrams: magnetCapacityGrams(1, 1),
        next: nextMagnet(1, 1),
      },
    ]);
    expect(gear.cable).toEqual({
      level: 1,
      label: 'Cable L1',
      reachCells: 3,
      reachMeters: 9,
      next: nextCable(1),
    });
    expect(gear.cargo).toEqual([
      {
        vehicleClass: 1,
        level: 1,
        label: 'Starter car hold L1',
        capacityGrams: cargoCapacityGrams(1, 1),
        next: nextCargo(1, 1),
      },
    ]);
    expect(gear.detector).toEqual({
      detector: undefined,
      label: 'Metal detector',
      next: nextDetector(0),
    });
    expect(gear.bombKit).toEqual({
      label: 'Bomb Disposal Kit',
      owned: false,
      next: { kind: 'buy', sku: BOMB_KIT_SKU, name: 'Bomb Disposal Kit', price: BOMB_KIT_PRICE },
    });
    expect(gear.nextVehicle).toMatchObject({ sku: vehicleSku(2) });
  });

  it('lists every owned vehicle, marks the one in use, and reads each level', () => {
    const gear = gearOf({
      vehicleClass: 2,
      magnetLevel: [3, 2, 0, 0],
      cargoLevel: [2, 1, 0, 0],
      cableLevel: 3,
      detectorLevel: 2,
      bombKit: true,
    });
    expect(gear.vehicles.map((vehicle) => [vehicle.name, vehicle.inUse])).toEqual([
      ['Starter car', false],
      ['Pickup', true],
    ]);
    expect(gear.magnets.map((magnet) => [magnet.label, magnet.capacityGrams])).toEqual([
      ['Rope magnet L3', magnetCapacityGrams(1, 3)],
      ['Winch magnet L2', magnetCapacityGrams(2, 2)],
    ]);
    expect(gear.magnets[0]?.next).toEqual({ kind: 'max' });
    expect(gear.cable).toMatchObject({ label: 'Cable L3', reachCells: 16, next: { kind: 'max' } });
    expect(gear.cargo.map((hold) => [hold.label, hold.capacityGrams])).toEqual([
      ['Starter car hold L2', cargoCapacityGrams(1, 2)],
      ['Pickup hold L1', cargoCapacityGrams(2, 1)],
    ]);
    expect(gear.detector.label).toBe('Coil detector L2');
    expect(gear.detector.next).toMatchObject({ sku: detectorSku(3) });
    expect(gear.bombKit).toEqual({
      label: 'Bomb Disposal Kit',
      owned: true,
      next: { kind: 'max' },
    });
    expect(gear.nextVehicle).toMatchObject({ sku: vehicleSku(3) });
  });

  it('never lists a class the player does not own', () => {
    const gear = gearOf({ ...STARTER, cargoLevel: [1, 2, 0, 0] });
    expect(gear.cargo.map((hold) => hold.vehicleClass)).toEqual([1]);
    expect(gear.magnets.map((magnet) => magnet.toolClass)).toEqual([1]);
  });
});
