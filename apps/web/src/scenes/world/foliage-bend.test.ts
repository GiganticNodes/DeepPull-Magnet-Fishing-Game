import {
  AppBase,
  AppOptions,
  BLEND_NORMAL,
  BoundingBox,
  CULLFACE_NONE,
  NullGraphicsDevice,
  SHADERLANGUAGE_GLSL,
  StandardMaterial,
  Vec3,
  type Material,
} from 'playcanvas';
import { describe, expect, it } from 'vitest';

import { blendPasses } from '../../engine/scene/blend-passes.ts';
import { FoliagePush, createInteractor } from '../../systems/foliage/foliage-push.ts';
import {
  bendOf,
  foliageChunk,
  foliageMaterial,
  isFoliageMaterial,
  plantShapeOf,
  type PlantVertex,
} from './foliage-bend.ts';
import { createBandMaterial } from './instancing.ts';

const device = new NullGraphicsDevice({ width: 1, height: 1 });

// The engine's shader chunks of a device are registered when an application starts on it.
const app = new AppBase(document.createElement('canvas'));
const options = new AppOptions();
options.graphicsDevice = device;
app.init(options);

const SHAPE = { base: 0, height: 1.2 };

function chunkOf(material: Material, name: string): string | undefined {
  return material.getShaderChunks(SHADERLANGUAGE_GLSL).get(name) as string | undefined;
}

/** A push with one walker standing at (x, z), held long enough to push at full strength. */
function pushAt(x: number, z: number): FoliagePush {
  const push = new FoliagePush();
  const walker = { ...createInteractor(), id: 0, x, z, radius: 0.42, bottom: 0, top: 1.8 };
  for (let frame = 0; frame < 60; frame += 1) push.update(1 / 60, [walker], 1);
  return push;
}

function vertex(x: number, localY: number, z: number): PlantVertex {
  return { x, y: localY, z, localY, rootX: 0, rootY: 0, rootZ: 0, scaleY: 1 };
}

describe('the bend chunk', () => {
  it('bends the world position right after it is made', () => {
    const chunk = foliageChunk(device);
    expect(chunk).toContain('uniform vec4 uFoliageContact[');
    const made = chunk.indexOf('vec4 posW = modelMatrix * vec4(localPos, 1.0);');
    const bent = chunk.indexOf('posW.xyz = foliageBend(posW.xyz, localPos, modelMatrix);');
    expect(made).toBeGreaterThan(0);
    expect(bent).toBeGreaterThan(made);
  });

  it('is shared per material, kind, and shape, and marked', () => {
    const base = new StandardMaterial();
    const bush = foliageMaterial(device, base, 'bush', SHAPE);
    expect(foliageMaterial(device, base, 'bush', SHAPE)).toBe(bush);
    expect(foliageMaterial(device, base, 'reeds', SHAPE)).not.toBe(bush);
    expect(isFoliageMaterial(bush)).toBe(true);
    expect(isFoliageMaterial(base)).toBe(false);
    expect(chunkOf(base, 'transformVS')).toBeUndefined();
  });

  it('stays in every pass of a blended plant', () => {
    const base = new StandardMaterial();
    base.blendType = BLEND_NORMAL;
    base.cull = CULLFACE_NONE;
    base.opacity = 1;
    const plant = foliageMaterial(device, base, 'reeds', SHAPE);
    const passes = blendPasses(plant);
    expect(passes.length).toBe(3);
    for (const pass of passes)
      expect(chunkOf(pass.material, 'transformVS')).toContain('foliageBend');
  });

  it('keeps the distance test of the scatter bands beside it', () => {
    const plant = foliageMaterial(device, new StandardMaterial(), 'bush', SHAPE);
    const band = createBandMaterial(device, plant, 0, 40);
    expect(chunkOf(band, 'transformVS')).toContain('foliageBend');
    expect(chunkOf(band, 'transformCoreVS')).toContain('uBand');
    band.destroy();
  });

  it('reads a plant shape from its bounds', () => {
    const box = new BoundingBox(new Vec3(0, 0.6, 0), new Vec3(0.7, 0.6, 0.7));
    expect(plantShapeOf(box)).toEqual({ base: 0, height: 1.2 });
  });
});

describe('the bend of a plant', () => {
  it('pushes the leaves away from a body, the top most and the base not at all', () => {
    const push = pushAt(0, -0.2);
    const [baseX, , baseZ] = bendOf(vertex(0.1, 0, 0.1), push, SHAPE, 0.38);
    expect(baseX).toBeCloseTo(0.1);
    expect(baseZ).toBeCloseTo(0.1);
    const middle = bendOf(vertex(0, 0.6, 0.1), push, SHAPE, 0.38);
    const top = bendOf(vertex(0, 1.2, 0.1), push, SHAPE, 0.38);
    // Away from the body behind it (+Z), the top farther than the middle.
    expect(middle[2]).toBeGreaterThan(0.1);
    expect(top[2] - 0.1).toBeGreaterThan(middle[2] - 0.1);
    // A bent stem comes down a little, and never past the bend the plant allows.
    expect(top[1]).toBeLessThan(1.2);
    expect(Math.hypot(top[0], top[2] - 0.1)).toBeLessThanOrEqual(0.38 * 1.2 + 1e-6);
  });

  it('leaves plants far from every body as they stand', () => {
    const push = pushAt(10, 10);
    expect(bendOf(vertex(0, 1.2, 0), push, SHAPE, 0.38)).toEqual([0, 1.2, 0]);
  });
});
