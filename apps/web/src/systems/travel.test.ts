import { describe, expect, it } from 'vitest';

import {
  locationOf,
  needsTow,
  ownedVehicles,
  selectableVehicles,
  towSeconds,
  travelOptions,
  type Traveler,
} from './travel.ts';

/** A player right after registration: in Town with the starter car and the pond permit. */
const NEWCOMER: Traveler = {
  location: 0,
  vehicleClass: 1,
  lakePermits: 0b0001,
  magnetLevel: [1, 0, 0, 0],
  fuel: [0, 0, 0, 0],
};

/** A player who owns the pickup and every permit. */
const PICKUP_OWNER: Traveler = {
  ...NEWCOMER,
  lakePermits: 0b1111,
  magnetLevel: [3, 1, 0, 0],
  fuel: [0, 200, 0, 0],
};

function optionFor(traveler: Traveler, vehicleClass: 1 | 2 | 3 | 4, name: string) {
  const option = travelOptions(traveler, vehicleClass).find((o) => o.destination.name === name);
  if (option === undefined) throw new Error(`No option for ${name}.`);
  return option;
}

describe('travelOptions', () => {
  it('lists every other place with distance, time, and fuel', () => {
    const options = travelOptions(NEWCOMER, 1);
    expect(options.map((option) => option.destination.name)).toEqual([
      'Village Pond',
      'Forest Lake',
      'City River',
      'Quarry Lake',
    ]);
    const pond = optionFor(NEWCOMER, 1, 'Village Pond');
    expect(pond).toMatchObject({ meters: 800, seconds: 36, fuelNeeded: 0, blocker: undefined });
  });

  it('measures a trip between two lakes through the town junction', () => {
    const atPond = { ...PICKUP_OWNER, location: 1, vehicleClass: 2 };
    const forest = optionFor(atPond, 2, 'Forest Lake');
    expect(forest.meters).toBe(2_300);
    expect(forest.fuelNeeded).toBe(23);
    expect(optionFor(atPond, 2, 'Town')).toMatchObject({ meters: 800, fuelNeeded: 8 });
  });

  it('names the missing permit before anything else', () => {
    expect(optionFor(NEWCOMER, 1, 'Forest Lake').blocker).toBe('permit');
    expect(optionFor(NEWCOMER, 1, 'Quarry Lake').blocker).toBe('permit');
  });

  it('knows which roads take which vehicle', () => {
    const truckOwner = { ...PICKUP_OWNER, magnetLevel: [3, 3, 1, 0], fuel: [0, 200, 600, 0] };
    expect(optionFor(truckOwner, 3, 'Forest Lake').blocker).toBe('vehicle');
    expect(optionFor(truckOwner, 3, 'City River').blocker).toBeUndefined();
  });

  it('refuses a trip the tank does not cover', () => {
    const dry = { ...PICKUP_OWNER, fuel: [0, 7, 0, 0] };
    expect(optionFor(dry, 2, 'Village Pond').blocker).toBe('fuel');
    expect(optionFor(dry, 1, 'Village Pond').blocker).toBeUndefined();
  });
});

describe('vehicles', () => {
  it('counts a vehicle as owned once its magnet exists', () => {
    expect(ownedVehicles(NEWCOMER)).toEqual([1]);
    expect(ownedVehicles(PICKUP_OWNER)).toEqual([1, 2]);
  });

  it('lets the player change vehicles in Town only', () => {
    expect(selectableVehicles(PICKUP_OWNER)).toEqual([1, 2]);
    expect(selectableVehicles({ ...PICKUP_OWNER, location: 3, vehicleClass: 2 })).toEqual([2]);
  });
});

describe('towing', () => {
  it('is needed at a lake when the tank does not reach Town', () => {
    const stranded = { ...PICKUP_OWNER, location: 4, vehicleClass: 2, fuel: [0, 24, 0, 0] };
    expect(needsTow(stranded)).toBe(true);
    expect(needsTow({ ...stranded, fuel: [0, 25, 0, 0] })).toBe(false);
  });

  it('is never needed in Town or with the starter car', () => {
    expect(needsTow(PICKUP_OWNER)).toBe(false);
    expect(needsTow({ ...NEWCOMER, location: 1 })).toBe(false);
  });

  it('takes twice the minimum travel time', () => {
    expect(towSeconds(4)).toBe(224);
  });
});

describe('locationOf', () => {
  it('refuses a location the contract cannot hold', () => {
    expect(() => locationOf({ location: 9 })).toThrow(RangeError);
  });
});
