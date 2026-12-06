import { describe, expect, it } from 'vitest';

import { MODEL_SLOTS } from '../../assets/manifest.ts';
import {
  CAMERA_RAY_GROUPS,
  CHARACTER_GROUPS,
  groupsMeet,
  solidGroups,
} from './collision-groups.ts';
import {
  LOCATION_ASSET_SOLIDS,
  SCATTER_SOLIDS,
  SLOT_SOLIDS,
  solidOf,
  type SolidRule,
} from './solid-rules.ts';
import { boxGeometry, cylinderGeometry, joinGeometry } from './test-geometry.ts';

function rule(slot: keyof typeof SLOT_SOLIDS): SolidRule {
  const found = SLOT_SOLIDS[slot];
  if (found === undefined) throw new Error(`No rule for ${slot}.`);
  return found;
}

describe('solid rules', () => {
  it('name only model slots that exist', () => {
    const ids = new Set(MODEL_SLOTS.map((slot) => slot.id));
    for (const slot of Object.keys(SLOT_SOLIDS)) expect(ids.has(slot as never)).toBe(true);
  });

  it('keep bushes, grass, reeds, lily pads, and animals passable', () => {
    expect(SCATTER_SOLIDS.bush).toBeUndefined();
    for (const passable of ['A-010', 'A-011', 'A-012', 'A-015', 'C-192', 'C-195', 'C-202']) {
      expect(LOCATION_ASSET_SOLIDS.has(passable)).toBe(false);
    }
    for (const solid of ['A-008', 'A-009', 'B-075', 'B-076', 'A-013', 'A-014', 'A-020']) {
      expect(LOCATION_ASSET_SOLIDS.has(solid)).toBe(true);
    }
  });

  it('measure a tree by its trunk, never its canopy', () => {
    const tree = joinGeometry(
      cylinderGeometry(0.05, 0, 0.45, 0, 4),
      boxGeometry([-4, 2.5, -4], [4, 8, 4]),
    );
    const shape = solidOf(rule('tree-broadleaf'), tree);
    expect(shape?.kind).toBe('cylinder');
    if (shape?.kind !== 'cylinder') return;
    expect(shape.radius).toBeGreaterThan(0.4);
    expect(shape.radius).toBeLessThan(0.5);
    expect(shape.top).toBeLessThanOrEqual(4.5);
  });

  it('measure a tree by its trunk when a low branch reaches far into the band', () => {
    const tree = joinGeometry(
      cylinderGeometry(0.05, 0, 0.45, 0, 4),
      boxGeometry([0.3, 1, -0.05], [3, 1.2, 0.05]),
    );
    const shape = solidOf(rule('tree-broadleaf'), tree);
    expect(shape?.kind).toBe('cylinder');
    if (shape?.kind !== 'cylinder') return;
    // The branch pulls the center a little, never by more than a hand's width.
    expect(Math.abs(shape.x - 0.05)).toBeLessThan(0.1);
    expect(Math.abs(shape.z)).toBeLessThan(0.05);
    expect(shape.radius).toBeLessThan(0.6);
  });

  it('measure a building by its walls at walking height, not its eaves or its slab', () => {
    const building = joinGeometry(
      boxGeometry([-5, 0, -4], [5, 4, 4]),
      // The roof reaches over the front; the slab in front of the door is low.
      boxGeometry([-6, 4, -5], [6, 6, 6]),
      boxGeometry([-3, 0, 4], [3, 0.2, 7]),
    );
    const shape = solidOf(rule('scrap-shop'), building);
    expect(shape?.kind).toBe('hull');
    if (shape?.kind !== 'hull') return;
    const xs = Array.from(shape.points).filter((_, index) => index % 3 === 0);
    const zs = Array.from(shape.points).filter((_, index) => index % 3 === 2);
    expect(Math.min(...xs)).toBeCloseTo(-5, 5);
    expect(Math.max(...xs)).toBeCloseTo(5, 5);
    expect(Math.max(...zs)).toBeCloseTo(4, 5);
    expect(shape.top).toBe(6);
  });

  it('measure a sign by its post, not the face or the arms over the ground (bug 96)', () => {
    const sign = joinGeometry(
      cylinderGeometry(0, 0, 0.05, 0, 2.2),
      boxGeometry([-0.45, 1.3, -0.03], [0.45, 2.2, 0.03]),
    );
    for (const id of ['sign-weight-limit', 'sign-narrow-road', 'sign-direction'] as const) {
      const shape = solidOf(rule(id), sign);
      expect(shape?.kind, id).toBe('cylinder');
      if (shape?.kind !== 'cylinder') return;
      expect(Math.hypot(shape.x, shape.z), id).toBeLessThan(0.02);
      expect(shape.radius, id).toBeLessThanOrEqual(0.2);
      expect(shape.bottom, id).toBeCloseTo(0, 5);
      expect(shape.top, id).toBeCloseTo(2.2, 5);
    }
    expect(LOCATION_ASSET_SOLIDS.get('A-020')).toBe(SLOT_SOLIDS['sign-weight-limit']);
  });

  it('give nothing for a model without triangles in the band', () => {
    expect(solidOf(rule('tree-conifer'), boxGeometry([-3, 3, -3], [3, 9, 3]))).toBeUndefined();
  });
});

describe('collision groups', () => {
  it('let the cameras meet the world and bulky things only', () => {
    // A collider without groups belongs to every group.
    expect(groupsMeet(CAMERA_RAY_GROUPS, 0xffffffff)).toBe(true);
    expect(groupsMeet(CAMERA_RAY_GROUPS, solidGroups('bulk'))).toBe(true);
    expect(groupsMeet(CAMERA_RAY_GROUPS, solidGroups('thin'))).toBe(false);
    expect(groupsMeet(CAMERA_RAY_GROUPS, CHARACTER_GROUPS)).toBe(false);
  });

  it('let every solid meet the player and the vehicle, which have no groups', () => {
    for (const groups of [solidGroups('bulk'), solidGroups('thin'), CHARACTER_GROUPS]) {
      expect(groupsMeet(0xffffffff, groups)).toBe(true);
      expect(groupsMeet(groups, 0xffffffff)).toBe(true);
    }
  });
});
