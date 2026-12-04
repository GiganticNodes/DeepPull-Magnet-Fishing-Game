import {
  AppBase,
  AppOptions,
  BoxGeometry,
  Mesh,
  NullGraphicsDevice,
  RenderComponentSystem,
  SHADERLANGUAGE_GLSL,
  StandardMaterial,
  type Material,
} from 'playcanvas';
import { describe, expect, it } from 'vitest';

import {
  InstanceBatch,
  LOD_CAMERA,
  createBandMaterial,
  createLodMaterial,
  distanceChunk,
  setLodCamera,
} from './instancing.ts';

const device = new NullGraphicsDevice({ width: 1, height: 1 });

// Entities need an application with the render component system; nothing is drawn.
const app = new AppBase(document.createElement('canvas'));
const options = new AppOptions();
options.graphicsDevice = device;
options.componentSystems = [RenderComponentSystem];
app.init(options);

function parameter(material: Material, name: string): unknown {
  return (material.getParameter(name) as { readonly data: unknown } | undefined)?.data;
}

describe('distance materials', () => {
  it('test the distance of an instance before its vertex leaves the local frame', () => {
    const chunk = distanceChunk(device, 'uniform float uTest;\n', '  localPos *= uTest;');
    expect(chunk.startsWith('uniform float uTest;')).toBe(true);
    const test = chunk.indexOf('localPos *= uTest;');
    expect(test).toBeGreaterThan(chunk.indexOf('vec3 getLocalPosition'));
    expect(test).toBeLessThan(chunk.indexOf('return localPos;'));
  });

  it('give near and far copies one program, and move the split', () => {
    const base = new StandardMaterial();
    const near = createLodMaterial(device, base, 'near', 40);
    const far = createLodMaterial(device, base, 'far', 40);
    const chunks = near.material.getShaderChunks(SHADERLANGUAGE_GLSL);
    expect(chunks.get('transformCoreVS')).toContain('instance_line4.xz');
    expect(far.material.getShaderChunks(SHADERLANGUAGE_GLSL).key).toBe(chunks.key);
    expect(parameter(near.material, 'uLodNear')).toBe(1);
    expect(parameter(far.material, 'uLodNear')).toBe(0);
    near.setSplit(90);
    expect(parameter(near.material, 'uLodSplit')).toBe(90);
    expect(base.hasShaderChunks).toBe(false);
  });

  it('measure every band from the shared camera, and end an endless band far away', () => {
    const band = createBandMaterial(device, new StandardMaterial(), 30, Infinity);
    expect(Array.from(parameter(band, 'uBand') as Float32Array)).toEqual([30, 1e9]);
    setLodCamera(12, -7);
    expect(parameter(band, 'uLodCamera')).toBe(LOD_CAMERA);
    expect(Array.from(LOD_CAMERA)).toEqual([12, -7]);
  });
});

describe('instance batches', () => {
  it('draw the copies pushed since the last begin, and grow when they do not fit', () => {
    const mesh = Mesh.fromGeometry(device, new BoxGeometry());
    mesh.incRefCount();
    const batch = new InstanceBatch(
      app,
      mesh,
      new StandardMaterial(),
      { cast: true, receive: false },
      2,
    );
    expect(batch.entity.render?.castShadows).toBe(true);
    expect(batch.entity.render?.receiveShadows).toBe(false);
    batch.begin();
    for (let index = 0; index < 5; index += 1) batch.push(index, 0, 0, 0, 1, 1, 1);
    batch.end();
    expect(batch.size).toBe(5);
    const instance = batch.entity.render?.meshInstances[0];
    expect(instance?.instancingCount).toBe(5);
    expect(instance?.cull).toBe(false);
    batch.begin();
    batch.end();
    expect(batch.size).toBe(0);
    batch.dispose();
    // The batch never destroys the mesh it draws.
    expect(mesh.vertexBuffer).not.toBeNull();
  });

  it('bound every copy, so a light with shadow bounds keeps them as casters', () => {
    const mesh = Mesh.fromGeometry(device, new BoxGeometry());
    mesh.incRefCount();
    const batch = new InstanceBatch(app, mesh, new StandardMaterial(), {
      cast: true,
      receive: false,
    });
    batch.begin();
    batch.push(100, 0, -40, 0, 1, 1, 1);
    batch.push(140, 2, -20, 0.5, 2, 2, 2);
    batch.end();
    const aabb = batch.entity.render?.meshInstances[0]?.aabb;
    // The box of the unit cube reaches its corner, sqrt(3) / 2, at the largest scale of 2.
    const reach = Math.sqrt(3);
    expect(aabb?.center.x).toBeCloseTo(120);
    expect(aabb?.center.z).toBeCloseTo(-30);
    expect(aabb?.halfExtents.x).toBeCloseTo(20 + reach);
    expect(aabb?.halfExtents.y).toBeCloseTo(1 + reach);
    expect(aabb?.halfExtents.z).toBeCloseTo(10 + reach);
    batch.dispose();
  });
});
