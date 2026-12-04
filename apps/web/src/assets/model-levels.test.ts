import {
  AppBase,
  AppOptions,
  BoundingBox,
  Entity,
  GraphNode,
  Mat4,
  Mesh,
  MeshInstance,
  NullGraphicsDevice,
  RenderComponentSystem,
  SEMANTIC_POSITION,
  StandardMaterial,
  TYPE_INT16,
  TYPE_UINT8,
  Vec3,
} from 'playcanvas';
import { describe, expect, it } from 'vitest';

import {
  LevelSwitch,
  bakedMesh,
  dequantize,
  finestBounds,
  floatStream,
  instancedCullDistance,
  instancedLevelSwitches,
  instancedSizeFactor,
  levelForDistance,
  levelOf,
  levelSwitches,
  modelLevels,
  sizeFactor,
} from './model-levels.ts';

const device = new NullGraphicsDevice({ width: 1, height: 1 });

// Entities need an application with the render component system; nothing is drawn.
const app = new AppBase(document.createElement('canvas'));
const options = new AppOptions();
options.graphicsDevice = device;
options.componentSystems = [RenderComponentSystem];
app.init(options);

/**
 * A triangle stored like the pipeline stores positions (ADR 0008): normalized int16, with the
 * dequantization scale in the node transform, padded to four components (an 8 byte stride).
 * PlayCanvas keeps the integers as they are.
 */
function quantizedTriangle(): Mesh {
  const mesh = new Mesh(device);
  mesh.setVertexStream(
    SEMANTIC_POSITION,
    [32767, 0, 0, 0, 0, 32767, 0, 0, -32767, -32767, 32767, 0],
    4,
    3,
    TYPE_INT16,
    true,
  );
  mesh.setIndices([0, 1, 2]);
  mesh.update();
  // The GLB parser takes the bounds from the accessor, dequantized; `update` used the integers.
  mesh.aabb = new BoundingBox(new Vec3(0, 0, 0.5), new Vec3(1, 1, 0.5));
  return mesh;
}

/** A model like the pipeline's: a root with `<slot>_LOD0..2` meshes at the same place. */
function threeLevelModel(): Entity {
  const root = new Entity('tree');
  const material = new StandardMaterial();
  for (const level of [0, 1, 2]) {
    const node = new Entity(`tree_LOD${level}`);
    node.addComponent('render', {
      meshInstances: [new MeshInstance(quantizedTriangle(), material)],
    });
    // The dequantization: 4 m of model per unit of the normalized values.
    node.setLocalScale(4, 4, 4);
    root.addChild(node);
  }
  return root;
}

describe('levels of detail', () => {
  it('read the level from the node names, or from the nearest named ancestor', () => {
    const root = new GraphNode('tree');
    const first = new GraphNode('tree_LOD0');
    const second = new GraphNode('tree_LOD1');
    const child = new GraphNode('leaves');
    root.addChild(first);
    root.addChild(second);
    second.addChild(child);
    expect(levelOf(first)).toBe(0);
    expect(levelOf(child)).toBe(1);
    expect(levelOf(root)).toBeUndefined();
  });

  it('pick a level by distance, and keep the shown one near a bound', () => {
    const switches = [50, 150] as const;
    expect(levelForDistance(10, switches, 3)).toBe(0);
    expect(levelForDistance(60, switches, 3)).toBe(1);
    expect(levelForDistance(200, switches, 3)).toBe(2);
    // A model with two levels never asks for a third.
    expect(levelForDistance(200, switches, 2)).toBe(1);
    // Just past a bound the shown level stays; well past it, it changes.
    expect(levelForDistance(52, switches, 3, 0)).toBe(0);
    expect(levelForDistance(56, switches, 3, 0)).toBe(1);
    expect(levelForDistance(48, switches, 3, 1)).toBe(1);
    expect(levelForDistance(44, switches, 3, 1)).toBe(0);
  });

  it('switch small models sooner and larger ones a little later', () => {
    const preset = [50, 150] as const;
    expect(levelSwitches(4, preset)).toEqual([50, 150]);
    expect(levelSwitches(4.5, preset)).toEqual([56.25, 168.75]);
    expect(sizeFactor(0.1)).toBe(0.25);
    expect(sizeFactor(1000)).toBe(1.25);
  });

  it('switch repeated props by their size, trees early, and drop small ones past their cull distance', () => {
    const preset = [50, 150] as const;
    // A pebble of 0.3 m leaves its finest level at a few meters and goes at 22.5 m.
    expect(instancedLevelSwitches(0.3, preset)).toEqual([3.75, 11.25]);
    expect(instancedCullDistance(0.3, preset)).toBe(22.5);
    // Trees take their coarser level past 30 m and stay drawn.
    expect(instancedLevelSwitches(7, preset)).toEqual([30, 90]);
    expect(instancedCullDistance(7, preset)).toBe(Infinity);
    expect(instancedSizeFactor(0.01)).toBe(0.05);
    expect(instancedSizeFactor(1000)).toBe(0.6);
  });
});

describe('quantized meshes', () => {
  it('decode normalized integers the way the GPU does', () => {
    expect(dequantize(32767, TYPE_INT16, true)).toBeCloseTo(1, 6);
    expect(dequantize(-32768, TYPE_INT16, true)).toBe(-1);
    expect(dequantize(255, TYPE_UINT8, true)).toBe(1);
    expect(dequantize(255, TYPE_UINT8, false)).toBe(255);
  });

  it('read a quantized stream as floats', () => {
    const stream = floatStream(quantizedTriangle(), SEMANTIC_POSITION);
    expect(stream?.components).toBe(4);
    expect(stream?.data[0]).toBeCloseTo(1, 4);
    expect(stream?.data[9]).toBeCloseTo(-1, 4);
  });

  it('bake a matrix into the vertices without clamping them to [-1, 1]', () => {
    const baked = bakedMesh(device, quantizedTriangle(), new Mat4().setScale(4, 4, 4));
    const positions: number[] = [];
    baked.getPositions(positions);
    expect(positions[0]).toBeCloseTo(4, 3);
    expect(positions[4]).toBeCloseTo(4, 3);
    expect(positions[6]).toBeCloseTo(-4, 3);
    expect(baked.aabb.halfExtents.x).toBeCloseTo(4, 3);
  });

  it('collect one baked mesh per level, finest first, in the model frame', () => {
    const levels = modelLevels(device, threeLevelModel());
    expect(levels.map((level) => level.level)).toEqual([0, 1, 2]);
    const positions: number[] = [];
    levels[0]?.parts[0]?.mesh.getPositions(positions);
    expect(positions[0]).toBeCloseTo(4, 3);
    expect(finestBounds(threeLevelModel()).radius).toBeGreaterThan(3);
  });
});

describe('LevelSwitch', () => {
  it('shows exactly one level of a mounted model at a time', () => {
    const model = threeLevelModel();
    // `enabled` reads true only for nodes in the scene.
    app.root.addChild(model);
    const levels = new LevelSwitch(model);
    expect(levels.count).toBe(3);
    const shown = () => model.children.map((child) => child.enabled);
    levels.update(10, [50, 150]);
    expect(shown()).toEqual([true, false, false]);
    levels.update(100, [50, 150]);
    expect(shown()).toEqual([false, true, false]);
    levels.update(400, [50, 150]);
    expect(shown()).toEqual([false, false, true]);
    expect(levels.current).toBe(2);
    levels.update(10, [50, 150], false);
    expect(shown()).toEqual([false, false, false]);
    model.destroy();
  });

  it('places the finest bounds where the model is, not at the origin', () => {
    const model = threeLevelModel();
    model.setLocalPosition(100, 0, 0);
    // The bounds are in the frame of the root, so moving the root does not move them.
    expect(finestBounds(model).center.distance(new Vec3(0, 0, 2))).toBeCloseTo(0, 5);
  });
});
