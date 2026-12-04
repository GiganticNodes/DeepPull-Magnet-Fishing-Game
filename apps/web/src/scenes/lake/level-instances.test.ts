import {
  AppBase,
  AppOptions,
  BoxGeometry,
  Entity,
  Mat4,
  Mesh,
  NullGraphicsDevice,
  RenderComponentSystem,
  StandardMaterial,
} from 'playcanvas';
import { describe, expect, it } from 'vitest';

import type { ModelLevel } from '../../assets/model-levels.ts';
import { LevelInstances, destroyLevels, poseMatrix, type InstancePose } from './level-instances.ts';

const device = new NullGraphicsDevice({ width: 1, height: 1 });

// Entities need an application with the render component system; nothing is drawn.
const app = new AppBase(document.createElement('canvas'));
const options = new AppOptions();
options.graphicsDevice = device;
options.componentSystems = [RenderComponentSystem];
app.init(options);

const MATERIAL = new StandardMaterial();

function levels(count: number): ModelLevel[] {
  return Array.from({ length: count }, (_, level) => {
    const mesh = Mesh.fromGeometry(device, new BoxGeometry());
    // The levels own their meshes, as `modelLevels` hands them out.
    mesh.incRefCount();
    return { level, parts: [{ mesh, material: MATERIAL }] };
  });
}

function poseAt(x: number, scale = 1): InstancePose {
  return { matrix: poseMatrix(x, 0, 0, 0, scale), x, y: 0, z: 0, scale };
}

function counts(batch: LevelInstances): number[] {
  return batch.batchCounts.map((entry) => entry.drawn);
}

/** How many copies the drawn mesh instances of a batch draw now, per child batch entity. */
function instanceCounts(batch: LevelInstances): number[] {
  return batch.group.children.map((child) => {
    const instance = child instanceof Entity ? child.render?.meshInstances[0] : undefined;
    return instance?.visible === true ? instance.instancingCount : 0;
  });
}

describe('LevelInstances', () => {
  it('draws every copy at the level its distance picks, one batch per level', () => {
    // A tree sized model (radius 4 m) of a location switches at 0.6 of the preset distances.
    const tree = levels(3);
    const batch = new LevelInstances(app, 'tree', tree, [poseAt(10), poseAt(60), poseAt(200)], 4);
    batch.update(0, 0, 0, [50, 150], 0);
    expect(batch.levels).toEqual([0, 1, 2]);
    expect(batch.drawn).toBe(3);
    // Casting batches first (empty without shadows), then the others: one copy per level.
    expect(counts(batch)).toEqual([0, 1, 0, 1, 0, 1]);
    expect(instanceCounts(batch)).toEqual([0, 1, 0, 1, 0, 1]);
    batch.dispose();
    destroyLevels(tree);
  });

  it('switches small copies sooner and leaves them out past their cull distance', () => {
    // A tuft (radius 0.5 m): levels at 6.25 and 18.75 m, culled past 37.5 m on these distances.
    const tuft = levels(2);
    const batch = new LevelInstances(app, 'tuft', tuft, [poseAt(5), poseAt(20), poseAt(40)], 0.5);
    batch.update(0, 0, 0, [50, 150], 40);
    expect(batch.levels).toEqual([0, 1, -1]);
    expect(batch.drawn).toBe(2);
    batch.dispose();
    destroyLevels(tuft);
  });

  it('casts shadows only for large assets near the camera, and refills only after a move', () => {
    const small = new LevelInstances(app, 'bush', levels(1), [poseAt(1, 1.5)], 1.2);
    const large = new LevelInstances(app, 'willow', levels(1), [poseAt(1, 1.2)], 5);
    small.update(0, 0, 0, [50, 150], 40);
    large.update(0, 0, 0, [50, 150], 40);
    expect(small.batchCounts.some((entry) => entry.casts)).toBe(false);
    expect(small.castingCopies).toEqual([false]);
    expect(large.castingCopies).toEqual([true]);
    // Trees within the shadow distance (plus their size) cast; the far one does not.
    const trees = new LevelInstances(
      app,
      'tree',
      levels(2),
      [poseAt(10), poseAt(43), poseAt(80)],
      4,
    );
    trees.update(0, 0, 0, [50, 150], 40);
    expect(trees.castingCopies).toEqual([true, true, false]);
    const casting = trees.batchCounts.filter((entry) => entry.casts);
    expect(casting.reduce((sum, entry) => sum + entry.drawn, 0)).toBe(2);
    // No shadow map, no casters.
    trees.update(0, 0, 0, [50, 150], 0);
    expect(trees.castingCopies).toEqual([false, false, false]);
    const moving = new LevelInstances(app, 'tree', levels(2), [poseAt(25)], 4);
    moving.update(0, 0, 0, [50, 150], 40);
    expect(moving.levels).toEqual([0]);
    // One meter is not enough to refill; the quality preset changing is.
    moving.update(1, 0, 0, [50, 150], 40);
    expect(moving.levels).toEqual([0]);
    moving.update(1, 0, 0, [30, 90], 40);
    expect(moving.levels).toEqual([1]);
    for (const batch of [small, large, trees, moving]) batch.dispose();
  });

  it('keeps the meshes of the levels alive until their owner lets them go', () => {
    const owned = levels(1);
    const mesh = owned[0]?.parts[0]?.mesh;
    if (mesh === undefined) throw new Error('One level has one part.');
    const batch = new LevelInstances(app, 'stone', owned, [poseAt(1)], 0.3);
    batch.update(0, 0, 0, [50, 150], 0);
    batch.dispose();
    expect(mesh.refCount).toBe(1);
    destroyLevels(owned);
    expect(mesh.refCount).toBe(0);
  });

  it('composes a pose of a position, a turn about +Y, and a scale', () => {
    const matrix = poseMatrix(1, 2, 3, Math.PI / 2, 2);
    // Column major: x axis, y axis, z axis, translation. A quarter turn about +Y takes +X to
    // -Z and +Z to +X.
    const expected = new Mat4().set([0, 0, -2, 0, 0, 2, 0, 0, 2, 0, 0, 0, 1, 2, 3, 1]);
    for (const [index, value] of expected.data.entries()) {
      expect(matrix.data[index]).toBeCloseTo(value, 9);
    }
  });
});
