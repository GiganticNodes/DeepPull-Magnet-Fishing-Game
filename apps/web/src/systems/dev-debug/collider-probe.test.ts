import { describe, expect, it } from 'vitest';

import { loadRapier } from '../../engine/physics/rapier.ts';
import { RAMP_GROUPS, solidGroups } from '../collision/collision-groups.ts';
import {
  boxOf,
  collidersNear,
  flatDistanceToBox,
  groupNames,
  isGroundEntry,
  ownerGuess,
  shapeName,
  vehicleContacts,
} from './collider-probe.ts';

describe('the collider probe of the debug API', () => {
  it('names shapes, groups, and likely owners', () => {
    expect(shapeName(1)).toBe('cuboid');
    expect(shapeName(10)).toBe('cylinder');
    expect(groupNames(0xffffffff)).toEqual(['default']);
    expect(groupNames(solidGroups('thin'))).toEqual(['thin']);
    expect(groupNames(RAMP_GROUPS)).toEqual(['ramp']);
    expect(ownerGuess('cuboid', 'none', ['thin'], false)).toMatch(/^thin prop/);
    expect(ownerGuess('cuboid', 'kinematicPosition', ['thin'], false)).toMatch(/^traffic car/);
    expect(ownerGuess('cuboid', 'dynamic', ['default'], true)).toMatch(/^vehicle/);
  });

  it('measures boxes and flat distances', () => {
    const box = boxOf([0, 0, 0, 2, 4, 6]);
    expect(box?.center).toEqual({ x: 1, y: 2, z: 3 });
    expect(box?.half).toEqual({ x: 1, y: 2, z: 3 });
    expect(flatDistanceToBox(5, 3, { x: 1, y: 0, z: 3 }, { x: 1, y: 1, z: 1 })).toBeCloseTo(3, 6);
    expect(flatDistanceToBox(1, 3, { x: 1, y: 0, z: 3 }, { x: 1, y: 1, z: 1 })).toBe(0);
    expect(isGroundEntry({ shape: 'heightfield', half: { x: 1, y: 1, z: 1 } })).toBe(true);
    expect(isGroundEntry({ shape: 'trimesh', half: { x: 40, y: 1, z: 2 } })).toBe(true);
    expect(isGroundEntry({ shape: 'trimesh', half: { x: 4, y: 1, z: 2 } })).toBe(false);
  });

  it('lists the colliders around a place and what a vehicle body touches', async () => {
    const R = await loadRapier();
    const world = new R.World({ x: 0, y: -9.81, z: 0 });
    // A post 2 m ahead, a wall 40 m away, and a vehicle body pushed against the post.
    world.createCollider(
      R.ColliderDesc.cylinder(1, 0.1)
        .setTranslation(0, 1, 2)
        .setCollisionGroups(solidGroups('thin')),
    );
    world.createCollider(R.ColliderDesc.cuboid(1, 1, 1).setTranslation(40, 1, 0));
    const body = world.createRigidBody(R.RigidBodyDesc.dynamic().setTranslation(0, 0.6, 1.45));
    world.createCollider(R.ColliderDesc.cuboid(0.9, 0.3, 0.5), body);
    world.step();
    const near = collidersNear(world, { x: 0, y: 0, z: 0 }, 15, {
      vehicle: { x: 0, y: 0.6, z: 1.45 },
    });
    expect(near.map((entry) => entry.shape).sort()).toEqual(['cuboid', 'cylinder']);
    const post = near.find((entry) => entry.shape === 'cylinder');
    expect(post?.owner).toMatch(/^thin prop/);
    expect(post?.size.radius).toBeCloseTo(0.1, 3);
    expect(near.find((entry) => entry.shape === 'cuboid')?.owner).toMatch(/^vehicle/);
    const contacts = vehicleContacts(world, { x: 0, y: 0.6, z: 1.45 });
    expect(contacts.some((contact) => contact.other.shape === 'cylinder' && !contact.ground)).toBe(
      true,
    );
    world.free();
  });
});
