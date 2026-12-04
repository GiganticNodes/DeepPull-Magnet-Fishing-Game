import { describe, expect, it } from 'vitest';

import { forgetBody, liveColliders, setBodyEnabled } from './live-collider.ts';
import { loadRapier, type Rapier, type RapierRigidBody, type RapierWorld } from './rapier.ts';

/**
 * Rapier 0.19.2 keeps a disabled body in its query pipeline. The player's walking capsule is
 * disabled at the driver's door while it drives; these checks pin the Rapier behaviour and show
 * that `liveColliders` keeps a ray and the vehicle's wheel rays off it.
 */

interface Scene {
  readonly R: Rapier;
  readonly world: RapierWorld;
  /** The kinematic body of the capsule, standing on the ground at the origin. */
  readonly body: RapierRigidBody;
  /** The capsule's collider handle. */
  readonly capsule: number;
}

async function sceneWithCapsule(): Promise<Scene> {
  const R = await loadRapier();
  const world = new R.World({ x: 0, y: -9.81, z: 0 });
  world.createCollider(R.ColliderDesc.cuboid(20, 0.5, 20).setTranslation(0, -0.5, 0));
  const body = world.createRigidBody(R.RigidBodyDesc.kinematicPositionBased());
  const capsule = world.createCollider(
    R.ColliderDesc.capsule(0.5, 0.35).setTranslation(0, 0.85, 0),
    body,
  );
  world.step();
  return { R, world, body, capsule: capsule.handle };
}

/** Height of the first surface a ray straight down from 5 m meets at the origin. */
function topAt(R: Rapier, world: RapierWorld, keep?: Parameters<RapierWorld['castRay']>[7]) {
  const ray = new R.Ray({ x: 0, y: 5, z: 0 }, { x: 0, y: -1, z: 0 });
  const hit = world.castRay(ray, 10, true, undefined, undefined, undefined, undefined, keep);
  return hit === null ? undefined : 5 - hit.timeOfImpact;
}

describe('liveColliders', () => {
  it('drops a body disabled through setBodyEnabled that a plain ray still meets', async () => {
    const { R, world, body } = await sceneWithCapsule();
    setBodyEnabled(world, body, false);
    world.step();
    // Rapier's own behaviour: the disabled capsule (top at 1.7 m) is still in the way.
    expect(topAt(R, world)).toBeCloseTo(1.7, 3);
    expect(topAt(R, world, liveColliders(world))).toBeCloseTo(0, 3);
    world.free();
  });

  it('keeps the body again once it is enabled', async () => {
    const { R, world, body } = await sceneWithCapsule();
    setBodyEnabled(world, body, false);
    setBodyEnabled(world, body, true);
    world.step();
    expect(topAt(R, world, liveColliders(world))).toBeCloseTo(1.7, 3);
    world.free();
  });

  it('forgets a removed body, so a new body with its slot counts again', async () => {
    const { R, world, body } = await sceneWithCapsule();
    setBodyEnabled(world, body, false);
    forgetBody(world, body);
    world.removeRigidBody(body);
    const again = world.createRigidBody(R.RigidBodyDesc.kinematicPositionBased());
    world.createCollider(R.ColliderDesc.ball(0.5).setTranslation(0, 0.5, 0), again);
    world.step();
    expect(topAt(R, world, liveColliders(world))).toBeCloseTo(1, 3);
    world.free();
  });

  it('keeps the wheels of a vehicle off a disabled capsule under them', async () => {
    const { R, world, body, capsule } = await sceneWithCapsule();
    setBodyEnabled(world, body, false);
    world.step();
    const chassis = world.createRigidBody(R.RigidBodyDesc.dynamic().setTranslation(0, 2.2, 0));
    world.createCollider(R.ColliderDesc.cuboid(0.8, 0.3, 1.8), chassis);
    const controller = world.createVehicleController(chassis);
    // One wheel straight over the capsule, its ray reaching below the ground.
    controller.addWheel(
      { x: 0, y: -0.3, z: 0 },
      { x: 0, y: -1, z: 0 },
      { x: -1, y: 0, z: 0 },
      2,
      0.35,
    );
    const flags = R.QueryFilterFlags.EXCLUDE_DYNAMIC;

    // Rapier's own behaviour: the wheel stands on the capsule's top.
    controller.updateVehicle(1 / 60, flags);
    expect(controller.wheelGroundObject(0)?.handle).toBe(capsule);
    expect(controller.wheelContactPoint(0)?.y).toBeCloseTo(1.7, 2);

    controller.updateVehicle(1 / 60, flags, undefined, liveColliders(world));
    expect(controller.wheelIsInContact(0)).toBe(true);
    expect(controller.wheelContactPoint(0)?.y).toBeCloseTo(0, 2);
    world.removeVehicleController(controller);
    world.free();
  });
});
