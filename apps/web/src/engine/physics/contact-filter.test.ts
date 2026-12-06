import { describe, expect, it } from 'vitest';

import { addContactFilter, keepsContact, stepHooks } from './contact-filter.ts';
import { loadRapier } from './rapier.ts';

/**
 * A box dropped onto a slab rests on it; with the pair filtered out (the vehicle's hull over a
 * location's own ground, where the region's heightfield is a stand-in) it falls through.
 */
async function drop(filtered: boolean): Promise<number> {
  const R = await loadRapier();
  const world = new R.World({ x: 0, y: -9.81, z: 0 });
  const slab = world.createCollider(R.ColliderDesc.cuboid(10, 0.5, 10).setTranslation(0, -0.5, 0));
  const body = world.createRigidBody(R.RigidBodyDesc.dynamic().setTranslation(0, 1, 0));
  const box = world.createCollider(R.ColliderDesc.cuboid(0.5, 0.5, 0.5), body);
  box.setActiveHooks(R.ActiveHooks.FILTER_CONTACT_PAIRS);
  const remove = addContactFilter(
    world,
    (a, b) =>
      !(
        filtered &&
        ((a === box.handle && b === slab.handle) || (b === box.handle && a === slab.handle))
      ),
  );
  const step = stepHooks(R, world);
  for (let frame = 0; frame < 120; frame += 1) world.step(step.events, step.hooks);
  const y = body.translation().y;
  remove();
  step.free();
  world.free();
  return y;
}

describe('the contact filter of the physics step', () => {
  it('keeps a pair by default and drops one a filter refuses', async () => {
    expect(await drop(false)).toBeCloseTo(0.5, 1);
    expect(await drop(true)).toBeLessThan(-2);
  });

  it('keeps every pair of a world without filters, and forgets a removed filter', async () => {
    const R = await loadRapier();
    const world = new R.World({ x: 0, y: -9.81, z: 0 });
    expect(keepsContact(world, 1, 2)).toBe(true);
    const remove = addContactFilter(world, () => false);
    expect(keepsContact(world, 1, 2)).toBe(false);
    remove();
    expect(keepsContact(world, 1, 2)).toBe(true);
    world.free();
  });
});
