import { describe, expect, it } from 'vitest';

import {
  loadRapier,
  type Rapier,
  type RapierCollider,
  type RapierWorld,
} from '../../engine/physics/rapier.ts';
import type { MountedLocation } from '../../state/location-store.ts';
import { forgetTerrainCollider, noteTerrainCollider, walkFilter } from './terrain-colliders.ts';

/**
 * The walk's filter runs inside Rapier's character controller. A filter that called into a
 * collider there (`shapeType()`) threw, lost its answer, and left the collider set borrowed, so
 * the world failed to free on teardown ("attempted to take ownership of Rust value while it was
 * borrowed").
 */

interface Scene {
  readonly R: Rapier;
  readonly world: RapierWorld;
  readonly heightfield: number;
}

/** A flat terrain heightfield at y = 0 and a location deck at y = 1 under the same spot. */
async function scene(): Promise<Scene> {
  const R = await loadRapier();
  const world = new R.World({ x: 0, y: -9.81, z: 0 });
  const heights = new Float32Array(9);
  const terrain = world.createCollider(
    R.ColliderDesc.heightfield(2, 2, heights, { x: 40, y: 1, z: 40 }),
  );
  noteTerrainCollider(world, terrain);
  world.createCollider(R.ColliderDesc.cuboid(5, 0.5, 5).setTranslation(0, -1.5, 0));
  world.step();
  return { R, world, heightfield: terrain.handle };
}

/** How far a capsule hovering 0.5 m over the terrain falls in one controller move. */
function fall(R: Rapier, world: RapierWorld, keep: (collider: RapierCollider) => boolean): number {
  const body = world.createRigidBody(
    R.RigidBodyDesc.kinematicPositionBased().setTranslation(0, 1.3, 0),
  );
  const capsule = world.createCollider(R.ColliderDesc.capsule(0.5, 0.3), body);
  world.step();
  const controller = world.createCharacterController(0.02);
  controller.computeColliderMovement(capsule, { x: 0, y: -1, z: 0 }, undefined, undefined, keep);
  const moved = controller.computedMovement().y;
  world.removeCharacterController(controller);
  world.removeRigidBody(body);
  return moved;
}

describe('walkFilter', () => {
  it('meets the terrain in the open region', async () => {
    const { R, world } = await scene();
    const filter = walkFilter(world);
    expect(fall(R, world, filter.keep)).toBeCloseTo(-0.5, 1);
    expect(() => {
      world.free();
    }).not.toThrow();
  });

  it('passes through the terrain at a mounted location, and the world still frees', async () => {
    const { R, world } = await scene();
    const filter = walkFilter(world);
    filter.state.location = {} as MountedLocation;
    // Down the whole meter: the terrain is left out.
    expect(fall(R, world, filter.keep)).toBeCloseTo(-1, 2);
    expect(() => {
      world.free();
    }).not.toThrow();
  });

  it('passes through the terrain over a channel', async () => {
    const { R, world } = await scene();
    const filter = walkFilter(world);
    filter.state.channel = true;
    expect(fall(R, world, filter.keep)).toBeCloseTo(-1, 2);
    world.free();
  });

  it('meets a terrain collider again once it is forgotten (its chunk was dropped)', async () => {
    const { R, world, heightfield } = await scene();
    forgetTerrainCollider(world, world.getCollider(heightfield));
    const filter = walkFilter(world);
    filter.state.location = {} as MountedLocation;
    expect(fall(R, world, filter.keep)).toBeCloseTo(-0.5, 1);
    world.free();
  });

  it('pins the Rapier fault: a filter that calls into a collider breaks the teardown', async () => {
    const { R, world } = await scene();
    fall(R, world, (collider) => collider.shapeType() !== R.ShapeType.HeightField);
    expect(() => {
      world.free();
    }).toThrow(/borrowed/);
  });
});
