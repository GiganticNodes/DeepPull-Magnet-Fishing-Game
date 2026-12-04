import {
  BufferGeometry,
  Group,
  InterleavedBuffer,
  InterleavedBufferAttribute,
  Matrix4,
  Mesh,
  MeshStandardMaterial,
} from 'three';
import { describe, expect, it } from 'vitest';

import {
  LevelSwitch,
  bakedGeometry,
  finestBounds,
  floatAttribute,
  instancedCullDistance,
  instancedLevelSwitches,
  instancedSizeFactor,
  levelForDistance,
  levelOf,
  levelSwitches,
  modelLevels,
  sizeFactor,
} from './model-levels.ts';

/**
 * A triangle stored like the pipeline stores positions (ADR 0008): normalized int16, padded to
 * an 8 byte stride (so three.js reads it as an interleaved attribute), with the dequantization
 * scale in the node matrix.
 */
function quantizedTriangle(): BufferGeometry {
  const stride = 4;
  const data = new Int16Array([32767, 0, 0, 0, 0, 32767, 0, 0, -32767, -32767, 32767, 0]);
  const geometry = new BufferGeometry();
  geometry.setAttribute(
    'position',
    new InterleavedBufferAttribute(new InterleavedBuffer(data, stride), 3, 0, true),
  );
  return geometry;
}

/** A model like the pipeline's: a root with `<slot>_LOD0..2` meshes at the same place. */
function threeLevelModel(): Group {
  const root = new Group();
  root.name = 'tree';
  const material = new MeshStandardMaterial();
  for (const level of [0, 1, 2]) {
    const mesh = new Mesh(quantizedTriangle(), material);
    mesh.name = `tree_LOD${level}`;
    // The dequantization: 4 m of model per unit of the normalized values.
    mesh.scale.setScalar(4);
    root.add(mesh);
  }
  return root;
}

describe('levels of detail', () => {
  it('read the level from the node names, or from the nearest named ancestor', () => {
    const model = threeLevelModel();
    const child = new Mesh();
    model.children[1]?.add(child);
    expect(levelOf(model.children[0] ?? model)).toBe(0);
    expect(levelOf(child)).toBe(1);
    expect(levelOf(model)).toBeUndefined();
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

describe('quantized geometry', () => {
  it('decodes normalized integers to floats', () => {
    const position = quantizedTriangle().getAttribute('position') as InterleavedBufferAttribute;
    const plain = floatAttribute(position);
    expect(plain.normalized).toBe(false);
    expect(plain.array).toBeInstanceOf(Float32Array);
    expect(plain.getX(0)).toBeCloseTo(1, 4);
    expect(plain.getY(2)).toBeCloseTo(-1, 4);
  });

  it('bakes a matrix into the vertices without clamping them to [-1, 1]', () => {
    const baked = bakedGeometry(quantizedTriangle(), new Matrix4().makeScale(4, 4, 4));
    const position = baked.getAttribute('position');
    expect(position.getX(0)).toBeCloseTo(4, 3);
    expect(position.getY(1)).toBeCloseTo(4, 3);
    expect(position.getX(2)).toBeCloseTo(-4, 3);
    // Baking into a copy of the quantized attribute instead would have clamped to 1.
    const naive = quantizedTriangle().applyMatrix4(new Matrix4().makeScale(4, 4, 4));
    expect(naive.getAttribute('position').getX(0)).toBeLessThanOrEqual(1);
  });

  it('collect one baked geometry per level, finest first, in the model frame', () => {
    const levels = modelLevels(threeLevelModel());
    expect(levels.map((level) => level.level)).toEqual([0, 1, 2]);
    const first = levels[0]?.parts[0]?.geometry.getAttribute('position');
    expect(first?.getX(0)).toBeCloseTo(4, 3);
    expect(finestBounds(threeLevelModel()).radius).toBeGreaterThan(3);
  });
});

describe('LevelSwitch', () => {
  it('shows exactly one level of a mounted model at a time', () => {
    const model = threeLevelModel();
    const levels = new LevelSwitch(model);
    expect(levels.count).toBe(3);
    const visible = () => model.children.map((child) => child.visible);
    levels.update(10, [50, 150]);
    expect(visible()).toEqual([true, false, false]);
    levels.update(100, [50, 150]);
    expect(visible()).toEqual([false, true, false]);
    levels.update(400, [50, 150]);
    expect(visible()).toEqual([false, false, true]);
    expect(levels.current).toBe(2);
    levels.update(10, [50, 150], false);
    expect(visible()).toEqual([false, false, false]);
  });
});
