import { BoxGeometry, InstancedMesh, Matrix4, MeshStandardMaterial } from 'three';
import { describe, expect, it } from 'vitest';

import type { ModelLevel } from '../../assets/model-levels.ts';
import { LevelInstances, poseMatrix, type InstancePose } from './level-instances.ts';

const MATERIAL = new MeshStandardMaterial();

function levels(count: number): ModelLevel[] {
  return Array.from({ length: count }, (_, level) => ({
    level,
    parts: [{ geometry: new BoxGeometry(1, 1, 1), material: MATERIAL }],
  }));
}

function poseAt(x: number, scale = 1): InstancePose {
  return { matrix: poseMatrix(x, 0, 0, 0, scale), x, y: 0, z: 0, scale };
}

function counts(batch: LevelInstances): number[] {
  return batch.group.children.map((mesh) => (mesh instanceof InstancedMesh ? mesh.count : 0));
}

describe('LevelInstances', () => {
  it('draws every copy at the level its distance picks, one batch per level', () => {
    // A tree sized model (radius 4 m) of a location switches at 0.6 of the preset distances.
    const batch = new LevelInstances('tree', levels(3), [poseAt(10), poseAt(60), poseAt(200)], 4);
    batch.update(0, 0, 0, [50, 150], 0);
    expect(batch.levels).toEqual([0, 1, 2]);
    expect(batch.drawn).toBe(3);
    // Casting meshes first (empty without shadows), then the others: one copy per level.
    expect(counts(batch)).toEqual([0, 1, 0, 1, 0, 1]);
    batch.dispose();
  });

  it('switches small copies sooner and leaves them out past their cull distance', () => {
    // A tuft (radius 0.5 m): levels at 6.25 and 18.75 m, culled past 37.5 m on these distances.
    const batch = new LevelInstances('tuft', levels(2), [poseAt(5), poseAt(20), poseAt(40)], 0.5);
    batch.update(0, 0, 0, [50, 150], 40);
    expect(batch.levels).toEqual([0, 1, -1]);
    expect(batch.drawn).toBe(2);
    batch.dispose();
  });

  it('casts shadows only for large assets near the camera, and refills only after a move', () => {
    const small = new LevelInstances('bush', levels(1), [poseAt(1, 1.5)], 1.2);
    const large = new LevelInstances('willow', levels(1), [poseAt(1, 1.2)], 5);
    small.update(0, 0, 0, [50, 150], 40);
    large.update(0, 0, 0, [50, 150], 40);
    expect(small.group.children.some((mesh) => mesh.castShadow)).toBe(false);
    expect(small.castingCopies).toEqual([false]);
    expect(large.castingCopies).toEqual([true]);
    // Trees within the shadow distance (plus their size) cast; the far one does not.
    const trees = new LevelInstances('tree', levels(2), [poseAt(10), poseAt(43), poseAt(80)], 4);
    trees.update(0, 0, 0, [50, 150], 40);
    expect(trees.castingCopies).toEqual([true, true, false]);
    const casting = trees.group.children.filter(
      (mesh): mesh is InstancedMesh => mesh instanceof InstancedMesh && mesh.castShadow,
    );
    expect(casting.reduce((sum, mesh) => sum + mesh.count, 0)).toBe(2);
    // No shadow map, no casters.
    trees.update(0, 0, 0, [50, 150], 0);
    expect(trees.castingCopies).toEqual([false, false, false]);
    const moving = new LevelInstances('tree', levels(2), [poseAt(25)], 4);
    moving.update(0, 0, 0, [50, 150], 40);
    expect(moving.levels).toEqual([0]);
    // One meter is not enough to refill; the quality preset changing is.
    moving.update(1, 0, 0, [50, 150], 40);
    expect(moving.levels).toEqual([0]);
    moving.update(1, 0, 0, [30, 90], 40);
    expect(moving.levels).toEqual([1]);
    for (const batch of [small, large, trees, moving]) batch.dispose();
  });

  it('composes a pose of a position, a turn about +Y, and a scale', () => {
    const matrix = poseMatrix(1, 2, 3, Math.PI / 2, 2);
    const expected = new Matrix4()
      .makeTranslation(1, 2, 3)
      .multiply(new Matrix4().makeRotationY(Math.PI / 2))
      .multiply(new Matrix4().makeScale(2, 2, 2));
    for (const [index, value] of expected.elements.entries()) {
      expect(matrix.elements[index]).toBeCloseTo(value, 9);
    }
  });
});
