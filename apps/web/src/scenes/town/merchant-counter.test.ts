import { describe, expect, it } from 'vitest';

import { CHARACTER_POSES } from '../../entities/characters/roster.ts';
import { counterScalePose } from '../../systems/town/counter-scale.ts';
import { MERCHANT_COUNTER, localToWorld } from './town-layout.ts';
import {
  merchantCounterCollider,
  merchantCounterFallback,
  merchantCounterPose,
  squareParts,
  townFurnitureColliders,
} from './town-models.ts';

describe("the merchant's counter", () => {
  const { x, back, front, width, top } = MERCHANT_COUNTER;

  it('stands where the counter is in his frame, turned as he is', () => {
    const merchant = CHARACTER_POSES.merchant;
    const pose = merchantCounterPose();
    const centre = localToWorld(merchant, x, (back + front) / 2);
    expect(pose.x).toBeCloseTo(centre.x, 9);
    expect(pose.z).toBeCloseTo(centre.z, 9);
    expect(pose.heading).toBeCloseTo(merchant.heading, 9);
  });

  it('collides as one block from the ground to its top, under the whole scale', () => {
    const box = merchantCounterCollider();
    expect(box.center[1] - box.half[1]).toBeCloseTo(0, 9);
    expect(box.center[1] + box.half[1]).toBeCloseTo(top, 9);
    expect(box.center[0] - box.half[0]).toBeCloseTo(x - width / 2, 9);
    expect(box.center[0] + box.half[0]).toBeCloseTo(x + width / 2, 9);
    expect(box.center[2] - box.half[2]).toBeCloseTo(back, 9);
    expect(box.center[2] + box.half[2]).toBeCloseTo(front, 9);
    // In the world, the scale stands on the collider's top.
    const scale = counterScalePose(CHARACTER_POSES.merchant);
    const pose = merchantCounterPose();
    const solid = townFurnitureColliders().find(
      (collider) =>
        Math.hypot(collider.center[0] - pose.x, collider.center[2] - pose.z) < 1e-6 &&
        Math.abs(collider.center[1] + collider.half[1] - top) < 1e-9,
    );
    if (solid === undefined) throw new Error('No counter collider.');
    const dx = scale.x - solid.center[0];
    const dz = scale.z - solid.center[2];
    const cos = Math.cos(solid.turn);
    const sin = Math.sin(solid.turn);
    expect(Math.abs(dx * cos - dz * sin)).toBeLessThan(solid.half[0]);
    expect(Math.abs(dx * sin + dz * cos)).toBeLessThan(solid.half[2]);
    expect(scale.y).toBeCloseTo(top, 9);
  });

  it('draws its placeholder around its own origin, not in the square', () => {
    const parts = merchantCounterFallback();
    const xs = parts.flatMap((part) => [
      part.at[0] - part.size[0] / 2,
      part.at[0] + part.size[0] / 2,
    ]);
    const zs = parts.flatMap((part) => [
      part.at[2] - part.size[2] / 2,
      part.at[2] + part.size[2] / 2,
    ]);
    expect(Math.min(...xs)).toBeCloseTo(-width / 2, 6);
    expect(Math.max(...xs)).toBeCloseTo(width / 2, 6);
    expect(Math.min(...zs)).toBeCloseTo(-(front - back) / 2, 6);
    expect(Math.max(...zs)).toBeCloseTo((front - back) / 2, 6);
    // The square keeps its paving, paths, and benches only.
    const merchant = CHARACTER_POSES.merchant;
    const near = squareParts().filter(
      (part) =>
        part.shape === 'box' &&
        Math.hypot(part.at[0] - merchant.x, part.at[2] - merchant.z) < 1 &&
        part.size[1] > 0.5,
    );
    expect(near).toHaveLength(0);
  });
});
