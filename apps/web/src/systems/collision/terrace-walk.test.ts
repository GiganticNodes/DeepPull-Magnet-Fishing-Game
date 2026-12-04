import { readFileSync } from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { glbGeometry } from '../../assets/glb-geometry.ts';
import { modelSlotOf } from '../../assets/manifest.ts';
import { loadRapier, type Rapier, type RapierWorld } from '../../engine/physics/rapier.ts';
import {
  CAPSULE_CENTER,
  CAPSULE_HALF_HEIGHT,
  CAPSULE_RADIUS,
  GRAVITY,
  WALK_SPEED,
} from '../../entities/player/on-foot.ts';
import { RUN_SPEED } from '../../entities/player/pace.ts';
import { driveCommand } from '../driving/handling.ts';
import { applyCommand, setUpWheels } from '../driving/vehicle-controller.ts';
import { hullMass, VEHICLE_SPECS, wheelPlacements } from '../driving/vehicle-specs.ts';
import { STEP_METERS } from '../locations/location-data.ts';
import { placeTerraces, type PlacedTerrace } from './solid-placement.ts';
import { TERRACED_SLOTS } from './solid-rules.ts';
import { measureTerraces } from './terraces.ts';

/**
 * The terraces of the shipped museum and fuel station in a Rapier world, walked and driven the
 * way the game moves the player and the car: the character controller of `PlayerRig` with its
 * gravity, and the starter car on Rapier's ray cast vehicle controller with the hull and the
 * wheels of `DrivenVehicle`. The player walks up the museum's steps to its door; the car drives
 * up the forecourt ramp into a pump lane under the canopy.
 */

const PUBLIC = path.resolve(import.meta.dirname, '..', '..', '..', 'public');
const ready = modelSlotOf('museum').available && modelSlotOf('fuel-station').available;
const STEP = 1 / 60;
/** The middle of the pump lane on the station's +X side: between the island and the slab's edge. */
const LANE = 4.9;

type Building = 'museum' | 'fuel-station';
/** The walk passes through the vehicle's ramps (`WALK_GROUPS`). */
const WALK_MEETS = ['wall', 'floor', 'stair'] as const;

/** A world with the parts of a building's terraces that a walker or a vehicle meets. */
async function worldWith(id: Building, meets: readonly PlacedTerrace['part'][]) {
  const rule = TERRACED_SLOTS[id];
  if (rule === undefined) throw new Error(`No terraces for ${id}.`);
  const geometry = await glbGeometry(readFileSync(path.join(PUBLIC, modelSlotOf(id).path)));
  const placed = placeTerraces(measureTerraces(geometry, rule), {
    x: 0,
    y: 0,
    z: 0,
    yaw: 0,
    scale: 1,
  });
  const R: Rapier = await loadRapier();
  const world: RapierWorld = new R.World({ x: 0, y: -GRAVITY, z: 0 });
  world.timestep = STEP;
  // The ground around the building.
  world.createCollider(R.ColliderDesc.cuboid(60, 0.5, 60).setTranslation(0, -0.5, 0));
  for (const { solid, part } of placed) {
    if (!meets.includes(part)) continue;
    if (solid.kind === 'cuboid') {
      const half = solid.yaw / 2;
      world.createCollider(
        R.ColliderDesc.cuboid(solid.halfX, solid.halfY, solid.halfZ)
          .setTranslation(solid.x, solid.y, solid.z)
          .setRotation({ x: 0, y: Math.sin(half), z: 0, w: Math.cos(half) }),
      );
    } else if (solid.kind === 'hull') {
      const desc = R.ColliderDesc.convexHull(solid.points);
      if (desc !== null) world.createCollider(desc);
    }
  }
  return { R, world };
}

describe.skipIf(!ready)('walking and driving the terraces of the shipped buildings', () => {
  it.each([
    ['walking', WALK_SPEED],
    ['running', RUN_SPEED],
  ])(
    'takes the player %s up the museum steps onto the portico, to the door',
    async (_, pace) => {
      const { R, world } = await worldWith('museum', WALK_MEETS);
      const body = world.createRigidBody(
        R.RigidBodyDesc.kinematicPositionBased().setTranslation(0.3, CAPSULE_CENTER + 0.02, 9.5),
      );
      const capsule = world.createCollider(
        R.ColliderDesc.capsule(CAPSULE_HALF_HEIGHT, CAPSULE_RADIUS),
        body,
      );
      // The controller of `PlayerRig`.
      const controller = world.createCharacterController(0.02);
      controller.enableAutostep(STEP_METERS, 0.15, false);
      controller.enableSnapToGround(0.4);
      controller.setMaxSlopeClimbAngle((50 * Math.PI) / 180);
      world.step();
      let fallSpeed = 0;
      // Six seconds toward the door (-Z), falling as `PlayerRig` falls.
      for (let frame = 0; frame < 360; frame += 1) {
        fallSpeed += GRAVITY * STEP;
        controller.computeColliderMovement(capsule, {
          x: 0,
          y: -fallSpeed * STEP,
          z: -pace * STEP,
        });
        if (controller.computedGrounded()) fallSpeed = 0;
        const move = controller.computedMovement();
        const at = body.translation();
        body.setNextKinematicTranslation({ x: at.x + move.x, y: at.y + move.y, z: at.z + move.z });
        world.step();
      }
      const end = body.translation();
      // Across the portico (its front edge is about 7 m out) to the plinth before the door.
      expect(end.z).toBeLessThan(4.6);
      // Standing on the portico or the plinth, 1.28 to 1.45 m up.
      expect(end.y - CAPSULE_CENTER).toBeGreaterThan(1.2);
      world.free();
    },
    60_000,
  );

  it('drives the starter car up the forecourt ramp into a pump lane under the canopy', async () => {
    const { R, world } = await worldWith('fuel-station', ['wall', 'floor', 'ramp', 'stair']);
    const spec = VEHICLE_SPECS[1];
    const mass = hullMass(spec);
    const hullCenter = spec.clearance + spec.hullHeight / 2;
    // Facing -Z (the models face +Z), the chassis origin on the ground, 11 m out in a lane.
    const chassis = world.createRigidBody(
      R.RigidBodyDesc.dynamic()
        .setTranslation(LANE, 0.02, 11)
        .setRotation({ x: 0, y: 1, z: 0, w: 0 })
        .setAngularDamping(1.2)
        .setLinearDamping(0.05)
        .setCanSleep(false),
    );
    // The hull of `DrivenVehicle`.
    world.createCollider(
      R.ColliderDesc.cuboid(spec.width / 2 - 0.05, spec.hullHeight / 2, spec.length / 2 - 0.05)
        .setTranslation(0, hullCenter, 0)
        .setFriction(0.4)
        .setMassProperties(
          mass.mass,
          { x: 0, y: mass.centerOfMassHeight - hullCenter, z: mass.centerOfMassZ },
          { x: mass.inertia[0], y: mass.inertia[1], z: mass.inertia[2] },
          { x: 0, y: 0, z: 0, w: 1 },
        ),
      chassis,
    );
    const controller = world.createVehicleController(chassis);
    setUpWheels(controller, spec);
    const wheels = wheelPlacements(spec);
    let highest = 0;
    // Half throttle until the car's front is at the pumps, then the brakes.
    for (let frame = 0; frame < 600; frame += 1) {
      const speed = controller.currentVehicleSpeed();
      // Back on the stick brakes while rolling; nothing pressed holds the stopped car.
      const throttle = chassis.translation().z > 3.9 ? 0.5 : speed > 0.8 ? -1 : 0;
      const command = driveCommand(spec, { x: 0, y: throttle }, speed, STEP);
      applyCommand(controller, wheels, command, command.steering);
      controller.updateVehicle(STEP);
      world.step();
      highest = Math.max(highest, chassis.translation().y);
    }
    const end = chassis.translation();
    // Beside the pumps: the front past the island's end post (z 2.44), the car on the slab.
    expect(end.z - spec.length / 2).toBeLessThan(2.44);
    expect(end.z).toBeGreaterThan(1);
    expect(end.y).toBeCloseTo(0.28, 1);
    // Both axles on the slab: level.
    expect(Math.abs(chassis.rotation().x) + Math.abs(chassis.rotation().z)).toBeLessThan(0.02);
    // Never thrown up by a seam or a kerb on the way.
    expect(highest).toBeLessThan(0.45);
    expect(Math.abs(end.x - LANE)).toBeLessThan(0.3);
    world.free();
  }, 60_000);
});
