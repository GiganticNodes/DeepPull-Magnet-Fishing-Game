import type { Accessor, Document, Node } from '@gltf-transform/core';
import { describe, expect, it } from 'vitest';

import { dedupProperties } from '../src/optimize/dedup.ts';
import { pruneUnused } from '../src/optimize/prune.ts';
import {
  dequantizationMatrix,
  multiplyMat4,
  quantizeAll,
  snapToBits,
} from '../src/optimize/quantize.ts';
import { reorderAll } from '../src/optimize/reorder.ts';
import { geometryStats, lodOf } from '../src/optimize/stats.ts';
import { captureReference, transformPoint, verifyWritten } from '../src/optimize/verify.ts';
import { weldAll } from '../src/optimize/weld.ts';
import { createIO, optimizeModel } from '../src/process-model.ts';
import { createModelDocument, createModelGlb, createWriterIO } from './fixtures.ts';

const { BYTE, UNSIGNED_BYTE, SHORT, UNSIGNED_SHORT, FLOAT } = {
  BYTE: 5120,
  UNSIGNED_BYTE: 5121,
  SHORT: 5122,
  UNSIGNED_SHORT: 5123,
  FLOAT: 5126,
} as const;

function attribute(document: Document, nodeName: string, semantic: string): Accessor {
  const node = document
    .getRoot()
    .listNodes()
    .find((candidate) => candidate.getName() === nodeName);
  const found = node?.getMesh()?.listPrimitives()[0]?.getAttribute(semantic);
  if (found === undefined || found === null) throw new Error(`No ${semantic} on ${nodeName}.`);
  return found;
}

function node(document: Document, name: string): Node {
  const found = document
    .getRoot()
    .listNodes()
    .find((candidate) => candidate.getName() === name);
  if (found === undefined) throw new Error(`No node ${name}.`);
  return found;
}

describe('quantization helpers', () => {
  it('snaps to the bit grid and clamps to the normalized range', () => {
    expect(snapToBits(0.5, 8, false)).toBeCloseTo(128 / 255, 10);
    expect(snapToBits(2, 14, true)).toBe(1);
    expect(snapToBits(-2, 14, true)).toBe(-1);
    expect(snapToBits(-0.25, 14, false)).toBe(0);
    expect(Math.abs(snapToBits(0.123456, 14, true) - 0.123456)).toBeLessThanOrEqual(0.5 / 8191);
  });

  it('multiplies column major matrices and dequantizes points', () => {
    const matrix = dequantizationMatrix({ offset: [1, 2, 3], scale: 4 });
    expect(transformPoint(matrix, [0.5, -0.5, 1])).toEqual([3, 0, 7]);
    const translate = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 10, 0, 0, 1] as Parameters<
      typeof multiplyMat4
    >[0];
    expect(transformPoint(multiplyMat4(translate, matrix), [0, 0, 0])).toEqual([11, 2, 3]);
  });
});

describe('optimizeModel', () => {
  it('quantizes a static model, keeps its LOD nodes, and places it where the source was', async () => {
    const io = await createIO();
    const source = await createModelGlb({ slot: 'jetty', lods: 3, translation: [2, 0, -1] });
    const result = await optimizeModel(io, source, { mode: 'png' });
    const written = await io.readBinary(result.bytes);

    expect(result.stats.meshNodes).toEqual(['jetty_LOD0', 'jetty_LOD1', 'jetty_LOD2']);
    expect(result.stats.lods).toEqual({ LOD0: 12, LOD1: 12, LOD2: 12 });
    expect(result.floatPositions).toEqual([]);
    expect(result.textureMode).toBe('png');
    expect(result.textures.map((texture) => texture.use).sort()).toEqual(['color', 'data', 'data']);

    const position = attribute(written, 'jetty_LOD0', 'POSITION');
    expect(position.getComponentType()).toBe(SHORT);
    expect(position.getNormalized()).toBe(true);
    expect(attribute(written, 'jetty_LOD0', 'NORMAL').getComponentType()).toBe(BYTE);
    expect(attribute(written, 'jetty_LOD0', 'TANGENT').getComponentType()).toBe(BYTE);
    expect(attribute(written, 'jetty_LOD0', 'TEXCOORD_0').getComponentType()).toBe(UNSIGNED_SHORT);
    expect(attribute(written, 'jetty_LOD0', 'COLOR_0').getComponentType()).toBe(UNSIGNED_BYTE);

    const used = written
      .getRoot()
      .listExtensionsUsed()
      .map((extension) => extension.extensionName);
    expect(used).toEqual(
      expect.arrayContaining(['EXT_meshopt_compression', 'KHR_mesh_quantization']),
    );

    // The node now carries the dequantization: in world space the box is where the source put
    // it, 1.6 x 2.2 x 6 m on the ground, moved by (2, 0, -1).
    const world = node(written, 'jetty_LOD0').getWorldMatrix();
    const min = [Infinity, Infinity, Infinity];
    const max = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < position.getCount(); i += 1) {
      const point = transformPoint(world, position.getElement(i, [0, 0, 0]));
      for (let axis = 0; axis < 3; axis += 1) {
        min[axis] = Math.min(min[axis] ?? Infinity, point[axis] ?? 0);
        max[axis] = Math.max(max[axis] ?? -Infinity, point[axis] ?? 0);
      }
    }
    const expectedMin = [1.2, 0, -4];
    const expectedMax = [2.8, 2.2, 2];
    for (let axis = 0; axis < 3; axis += 1) {
      expect(min[axis]).toBeCloseTo(expectedMin[axis] ?? 0, 3);
      expect(max[axis]).toBeCloseTo(expectedMax[axis] ?? 0, 3);
    }
    expect(result.maxPositionError).toBeLessThan(0.001);
  });

  it('welds duplicate vertices without losing triangles', () => {
    const document = createModelDocument({
      slot: 'crate',
      lods: 1,
      duplicateFace: true,
      texture: false,
    });
    const before = geometryStats(document);
    expect(before.vertices).toBe(28);
    weldAll(document);
    const after = geometryStats(document);
    expect(after.vertices).toBe(24);
    expect(after.triangles).toBe(before.triangles);
  });

  it('quantizes a skinned model through its inverse bind matrices and keeps its animation', async () => {
    const io = await createIO();
    const source = await createModelGlb({
      slot: 'duck',
      lods: 2,
      skinned: true,
      size: [0.4, 0.5, 0.6],
    });
    const result = await optimizeModel(io, source, { mode: 'png' });
    const written = await io.readBinary(result.bytes);

    expect(result.stats.animations).toEqual(['walk']);
    expect(written.getRoot().listAnimations()[0]?.getExtras()).toEqual({ fps: 30, speed: 1.4 });
    const weights = attribute(written, 'duck_LOD0', 'WEIGHTS_0');
    expect(weights.getComponentType()).toBe(UNSIGNED_BYTE);
    const array = weights.getArray();
    if (array === null) throw new Error('No weights.');
    for (let i = 0; i < weights.getCount(); i += 1) {
      expect(
        (array[i * 4] ?? 0) +
          (array[i * 4 + 1] ?? 0) +
          (array[i * 4 + 2] ?? 0) +
          (array[i * 4 + 3] ?? 0),
      ).toBe(255);
    }
    expect(attribute(written, 'duck_LOD0', 'POSITION').getComponentType()).toBe(SHORT);
    // The skinned node keeps the identity; the inverse bind matrices took the dequantization.
    const skinned = node(written, 'duck_LOD0');
    expect(skinned.getMatrix()).toEqual([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
    const inverseBind = skinned
      .getSkin()
      ?.getInverseBindMatrices()
      ?.getElement(0, new Array<number>(16).fill(0));
    expect(inverseBind?.[0]).not.toBeCloseTo(1, 6);
  });

  it('keeps float positions for a mesh whose node is animated', async () => {
    const io = await createIO();
    const source = await createModelGlb({ slot: 'chest', lods: 2, animatedNode: true });
    const result = await optimizeModel(io, source, { mode: 'png' });
    const written = await io.readBinary(result.bytes);
    expect(result.floatPositions).toEqual(['chest_LOD0: its node chest_LOD0 is animated']);
    expect(attribute(written, 'chest_LOD0', 'POSITION').getComponentType()).toBe(FLOAT);
    expect(attribute(written, 'chest_LOD1', 'POSITION').getComponentType()).toBe(SHORT);
    expect(result.stats.animations).toEqual(['open']);
  });

  it('records the texture mode none for a model without textures', async () => {
    const io = await createIO();
    const result = await optimizeModel(io, await createModelGlb({ slot: 'rope', texture: false }), {
      mode: 'png',
    });
    expect(result.textureMode).toBe('none');
    expect(result.textures).toEqual([]);
  });
});

describe('verifyWritten', () => {
  it('reports a node that lost its dequantization transform', async () => {
    const document = createModelDocument({ slot: 'bench', lods: 1, texture: false });
    pruneUnused(document);
    dedupProperties(document);
    weldAll(document);
    const io = await createIO();
    const { MeshoptEncoder } = await import('meshoptimizer');
    reorderAll(document, MeshoptEncoder);
    const reference = captureReference(document, geometryStats(document));
    const quantized = quantizeAll(document);
    node(document, 'bench_LOD0').setMatrix([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
    const written = await io.readBinary(await createWriterIO().writeBinary(document));
    const result = verifyWritten(reference, written, geometryStats(written), quantized);
    expect(result.problems).toContain('node bench_LOD0 is placed differently in the world');
  });

  it('names levels of detail from the node or its nearest named ancestor', () => {
    const document = createModelDocument({ slot: 'lamp', lods: 2, texture: false });
    const child = document.createNode('glass');
    node(document, 'lamp_LOD1').addChild(child);
    expect(lodOf(child)).toBe('LOD1');
    expect(lodOf(node(document, 'lamp'))).toBe('other');
  });
});
