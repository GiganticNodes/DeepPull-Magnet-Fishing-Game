import { describe, expect, it } from 'vitest';

import { pickInteractable, type Interactable } from '../interaction/registry.ts';
import type { Pose } from '../world-layout.ts';
import { TOWN_PARKING } from './route.ts';
import { CAB_LAYOUTS, toWorld } from './boarding.ts';
import { BOARD_REACH_METERS, nearestBodyPoint } from './board-reach.ts';
import { getInReach } from './vehicle-door.ts';
import { VEHICLE_SPECS } from './vehicle-specs.ts';

const CAR = CAB_LAYOUTS[1];
const VEHICLE = { x: 40, z: -12, heading: 0.6 };

function prompt(position: { x: number; z: number }, radius: number): Interactable {
  return {
    id: 'vehicle',
    position,
    radius,
    key: 'vehicle',
    label: 'Drive',
    onInteract: () => undefined,
  };
}

/** The vehicle key's target (F), as `PlayerRig` picks it each frame. */
function pickVehicle(candidates: readonly Interactable[], player: Pose): Interactable | undefined {
  return pickInteractable(candidates, player, 'vehicle');
}

/** The prompt as the vehicle rig places it for a player standing at `player`. */
function bodyPrompt(
  player: { x: number; z: number },
  vehicle: { x: number; z: number; heading: number } = VEHICLE,
): Interactable {
  return {
    ...prompt(nearestBodyPoint(CAR, vehicle, player), BOARD_REACH_METERS),
    anyFacing: true,
  };
}

describe('the reach of the Drive prompt', () => {
  it('lies on the body: inside the footprint, the nearest point to the player', () => {
    const door = toWorld(VEHICLE, CAR.stand.x, CAR.stand.z);
    const point = nearestBodyPoint(CAR, VEHICLE, door);
    const onSide = toWorld(VEHICLE, CAR.halfWidth, CAR.stand.z);
    expect(point.x).toBeCloseTo(onSide.x, 9);
    expect(point.z).toBeCloseTo(onSide.z, 9);
    const inside = toWorld(VEHICLE, 0.2, 0.3);
    expect(nearestBodyPoint(CAR, VEHICLE, inside)).toEqual(inside);
  });

  it('offers the car to a player beside the driver door facing along it', () => {
    const door = toWorld(VEHICLE, CAR.stand.x, CAR.stand.z);
    const player = { ...door, heading: VEHICLE.heading };
    expect(pickVehicle([bodyPrompt(player)], player)?.id).toBe('vehicle');
    // The bug: measured from the middle of the car, a player where getting out then left it
    // (1.22 m out, 0.42 m back) got no prompt.
    const old = { ...toWorld(VEHICLE, 1.22, -0.42), heading: VEHICLE.heading };
    expect(pickVehicle([bodyPrompt(old)], old)?.id).toBe('vehicle');
    const middle = prompt(VEHICLE, getInReach(VEHICLE_SPECS[1].length));
    expect(pickVehicle([middle], old)).toBeUndefined();
  });

  it('offers it from any side close to the body, whatever way the player faces', () => {
    for (const [x, z] of [
      [-1.4, 0],
      [0, -2.6],
      [0, 2.6],
      [1.6, 1.5],
    ] as const) {
      const at = toWorld(VEHICLE, x, z);
      for (const heading of [0, 1.5, 3, -1.5]) {
        const player = { ...at, heading };
        expect(pickVehicle([bodyPrompt(player)], player)?.id).toBe('vehicle');
      }
    }
  });

  it('offers it up to the reach from the body whatever way the player faces, and not beyond', () => {
    const at = toWorld(VEHICLE, CAR.halfWidth + BOARD_REACH_METERS - 0.05, 0);
    for (const heading of [VEHICLE.heading - Math.PI / 2, VEHICLE.heading + Math.PI / 2]) {
      const player = { ...at, heading };
      expect(pickVehicle([bodyPrompt(player)], player)?.id).toBe('vehicle');
    }
    const far = { ...toWorld(VEHICLE, CAR.halfWidth + BOARD_REACH_METERS + 0.05, 0), heading: 0 };
    expect(pickVehicle([bodyPrompt(far)], far)).toBeUndefined();
  });

  it('offers the parked car in Town where the player walked up beside it (bug 19)', () => {
    // Measured in the game: the spawn, and where holding D for 1.3 s from it left the player,
    // 1.77 m from the body and looking away from it (148 degrees). Both got no prompt.
    for (const player of [
      { x: 6.5, z: 7.5, heading: Math.PI * 0.75 },
      { x: 6.38, z: 9.01, heading: -1.02 },
    ]) {
      const offered = pickVehicle([bodyPrompt(player, TOWN_PARKING)], player);
      expect(offered?.id).toBe('vehicle');
    }
  });
});
