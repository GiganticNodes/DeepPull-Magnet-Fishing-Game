import {
  AppBase,
  AppOptions,
  NullGraphicsDevice,
  SHADERLANGUAGE_GLSL,
  StandardMaterial,
  type Material,
} from 'playcanvas';
import { describe, expect, it } from 'vitest';

import {
  LOD_CAMERA,
  createBandMaterial,
  createLodMaterial,
  distanceChunk,
  setLodCamera,
} from './instancing.ts';

const device = new NullGraphicsDevice({ width: 1, height: 1 });

// The engine's shader chunks of a device are registered when an application starts on it.
const app = new AppBase(document.createElement('canvas'));
const options = new AppOptions();
options.graphicsDevice = device;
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
