import { describe, expect, it } from 'vitest';

import { setBodyEnabled } from '../../engine/physics/live-collider.ts';
import { loadRapier, type Rapier, type RapierWorld } from '../../engine/physics/rapier.ts';
import {
  CAPSULE_CENTER,
  CAPSULE_HALF_HEIGHT,
  CAPSULE_RADIUS,
} from '../../entities/player/on-foot.ts';
import { CAB_LAYOUTS, clearOfBody, toWorld } from './boarding.ts';
import { placeExit, type ExitVehicle } from './exit-placement.ts';
import { createGroundProbe } from './exit-probe.ts';
import { TOWN_PARKING } from './route.ts';

/**
 * The way out of the car parked at the Town spawn, probed in a Rapier world (bug 19). The
 * player's walking capsule is disabled while it drives, where it got in: at the driver's door.
 * Rapier's queries still meet a disabled body, so the probe found the capsule there, refused the
 * driver's side, and let the player out on the passenger's side.
 */

const CAR = 1;
const CAR_HALF = { x: 0.85, y: 0.55, z: 1.95 };

interface Scene {
  readonly R: Rapier;
  readonly world: RapierWorld;
  readonly vehicle: ExitVehicle;
  /** Puts the player's capsule at the driver's door, enabled or not, and steps the world. */
  readonly parkPlayer: (enabled: boolean) => void;
}

async function townParking(): Promise<Scene> {
  const R = await loadRapier();
  const world = new R.World({ x: 0, y: -9.81, z: 0 });
  world.createCollider(
    R.ColliderDesc.cuboid(40, 0.5, 40).setTranslation(TOWN_PARKING.x, -0.5, TOWN_PARKING.z),
  );
  const vehicle: ExitVehicle = {
    x: TOWN_PARKING.x,
    y: 0.0076,
    z: TOWN_PARKING.z,
    heading: TOWN_PARKING.heading,
    upright: 1,
  };
  const half = TOWN_PARKING.heading / 2;
  const car = world.createRigidBody(
    R.RigidBodyDesc.kinematicPositionBased()
      .setTranslation(vehicle.x, vehicle.y, vehicle.z)
      .setRotation({ x: 0, y: Math.sin(half), z: 0, w: Math.cos(half) }),
  );
  world.createCollider(
    R.ColliderDesc.cuboid(CAR_HALF.x, CAR_HALF.y, CAR_HALF.z).setTranslation(0, 0.75, 0),
    car,
  );
  const layout = CAB_LAYOUTS[CAR];
  const door = toWorld(vehicle, layout.stand.x, layout.stand.z);
  const player = world.createRigidBody(
    R.RigidBodyDesc.kinematicPositionBased().setTranslation(door.x, 0, door.z),
  );
  world.createCollider(
    R.ColliderDesc.capsule(CAPSULE_HALF_HEIGHT, CAPSULE_RADIUS).setTranslation(
      0,
      CAPSULE_CENTER,
      0,
    ),
    player,
  );
  world.step();
  return {
    R,
    world,
    vehicle,
    parkPlayer: (enabled) => {
      setBodyEnabled(world, player, enabled);
      world.step();
    },
  };
}

describe('the way out of the car at the Town spawn (bug 19)', () => {
  it('is the driver door, though the disabled capsule of the player stands there', async () => {
    const { R, world, vehicle, parkPlayer } = await townParking();
    parkPlayer(false);
    const layout = CAB_LAYOUTS[CAR];
    const spot = placeExit(layout, vehicle, createGroundProbe(world, R).exit(vehicle));
    const stand = clearOfBody(layout, layout.stand);
    const door = toWorld(vehicle, stand.x, stand.z);
    expect(spot.side).toBe('driver');
    expect(spot.x).toBeCloseTo(door.x, 6);
    expect(spot.z).toBeCloseTo(door.z, 6);
    expect(spot.y).toBeCloseTo(0, 3);
    world.free();
  });

  it('is the passenger door when someone really stands at the driver door', async () => {
    const { R, world, vehicle, parkPlayer } = await townParking();
    parkPlayer(true);
    const spot = placeExit(CAB_LAYOUTS[CAR], vehicle, createGroundProbe(world, R).exit(vehicle));
    expect(spot.side).toBe('passenger');
    world.free();
  });
});
