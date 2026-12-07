import { describe, expect, it } from 'vitest';

import type { Trip } from '../world-sync.ts';
import { parkingPose } from './route.ts';
import { placementFor, type DrivePhase } from './trip-machine.ts';
import { TOW_TRUCK, VEHICLE_SPECS } from './vehicle-specs.ts';

/** A mined trip from Town to Village Pond that the vehicle has reached. */
const TRIP: Trip = {
  from: 0,
  to: 1,
  startedAt: 1_000,
  arrivalTime: 1_036,
  tow: false,
  known: true,
  reached: true,
};

const DRIVING: DrivePhase = { kind: 'driving', trip: TRIP };
const AT_POND: DrivePhase = { kind: 'parked', location: 1 };
const CAR = VEHICLE_SPECS[1];

describe('placementFor at the end of a trip (bug 140)', () => {
  it('keeps a vehicle the player drives into the area by hand where it is', () => {
    expect(placementFor(DRIVING, AT_POND, 1_040, CAR, TOW_TRUCK, true)).toEqual({ kind: 'keep' });
  });

  it('parks the vehicle at the landing after "Drive for me" or with the driver out', () => {
    const placement = placementFor(DRIVING, AT_POND, 1_040, CAR, TOW_TRUCK, false);
    if (placement.kind !== 'place') throw new Error('The vehicle is placed.');
    const landing = parkingPose(1);
    expect(placement.pose.x).toBeCloseTo(landing.x, 6);
    expect(placement.pose.z).toBeCloseTo(landing.z, 6);
  });

  it('still places the vehicle at a first look and after a tow, at the wheel or not', () => {
    expect(placementFor(undefined, AT_POND, 1_040, CAR, TOW_TRUCK, true).kind).toBe('place');
    const towing: DrivePhase = { kind: 'towing', trip: { ...TRIP, to: 0, tow: true } };
    const town: DrivePhase = { kind: 'parked', location: 0 };
    expect(placementFor(towing, town, 1_100, CAR, TOW_TRUCK, true).kind).toBe('place');
    // A trip that ends somewhere else than its destination (the chain moved on meanwhile).
    const river: DrivePhase = { kind: 'parked', location: 3 };
    expect(placementFor(DRIVING, river, 4_600, CAR, TOW_TRUCK, true).kind).toBe('place');
  });
});

describe('placementFor at the arrival of a trip sent on departure (ADR 0018)', () => {
  const inTown: DrivePhase = { kind: 'parked', location: 0 };

  it('keeps the vehicle the player drives on the road where it is', () => {
    expect(placementFor(inTown, AT_POND, 1_040, CAR, TOW_TRUCK, true)).toEqual({ kind: 'keep' });
  });

  it('parks a vehicle nobody drives at the landing, as before', () => {
    expect(placementFor(inTown, AT_POND, 1_040, CAR, TOW_TRUCK, false).kind).toBe('place');
  });
});
