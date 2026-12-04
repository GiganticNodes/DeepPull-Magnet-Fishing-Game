import { describe, expect, it } from 'vitest';

import { pickInteractable } from '../interaction/registry.ts';
import {
  DOOR_CLEARANCE_METERS,
  GET_IN_MARGIN_METERS,
  driverDoorPose,
  getInReach,
} from './vehicle-door.ts';
import { VEHICLE_SPECS } from './vehicle-specs.ts';

describe('getting in and out of the vehicle', () => {
  it('reaches the vehicle from a little past its ends', () => {
    expect(getInReach(3.9)).toBeCloseTo(3.9 / 2 + GET_IN_MARGIN_METERS, 10);
    for (const spec of Object.values(VEHICLE_SPECS)) {
      expect(getInReach(spec.length)).toBeGreaterThan(spec.length / 2);
    }
  });

  it('gets out on the left of the vehicle, clear of its side, facing its way', () => {
    // Facing +z, the left is +x.
    const pose = driverDoorPose({ x: 10, z: 5, heading: 0 }, 1.7);
    expect(pose.x).toBeCloseTo(10 + 1.7 / 2 + DOOR_CLEARANCE_METERS, 10);
    expect(pose.z).toBeCloseTo(5, 10);
    expect(pose.heading).toBe(0);
    // Facing +x, the left is -z.
    const turned = driverDoorPose({ x: 0, z: 0, heading: Math.PI / 2 }, 2);
    expect(turned.x).toBeCloseTo(0, 10);
    expect(turned.z).toBeCloseTo(-(1 + DOOR_CLEARANCE_METERS), 10);
  });

  it('lets a player who just got out get back in', () => {
    const vehicle = { x: 3, z: -4, heading: 0.7 };
    const spec = VEHICLE_SPECS[1];
    const door = driverDoorPose(vehicle, spec.width);
    const facing = { ...door, heading: Math.atan2(vehicle.x - door.x, vehicle.z - door.z) };
    const picked = pickInteractable(
      [
        {
          id: 'vehicle',
          position: vehicle,
          radius: getInReach(spec.length),
          label: 'Drive',
          onInteract: () => undefined,
        },
      ],
      facing,
    );
    expect(picked?.id).toBe('vehicle');
  });
});
