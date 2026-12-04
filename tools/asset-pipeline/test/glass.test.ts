import zlib from 'node:zlib';

import { Document, type Material, type Primitive } from '@gltf-transform/core';
import { describe, expect, it } from 'vitest';

import {
  GLASS_SPLIT_VERSION,
  OPAQUE_SUFFIX,
  glassCacheTag,
  glassMask,
  splitGlass,
} from '../src/optimize/glass.ts';
import { geometryStats } from '../src/optimize/stats.ts';
import { createIO, optimizeModel } from '../src/process-model.ts';
import { createModelDocument, createWriterIO } from './fixtures.ts';

const SIZE = 16;
/** Texel columns from here on are glass (alpha 100 of 255); the rest is solid. */
const GLASS_FROM = 10;

/** A 16 x 16 RGBA PNG, solid on the left and glass from column `GLASS_FROM`. */
function halfGlassPng(): Uint8Array {
  const chunk = (type: string, data: Uint8Array) => {
    const length = Buffer.alloc(4);
    length.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(zlib.crc32(body));
    return Buffer.concat([length, body, crc]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(SIZE, 0);
  header.writeUInt32BE(SIZE, 4);
  header[8] = 8;
  header[9] = 6;
  const rows = Buffer.alloc((SIZE * 4 + 1) * SIZE);
  for (let y = 0; y < SIZE; y += 1) {
    for (let x = 0; x < SIZE; x += 1) {
      rows.set([90, 110, 130, x >= GLASS_FROM ? 100 : 255], y * (SIZE * 4 + 1) + 1 + x * 4);
    }
  }
  return new Uint8Array(
    Buffer.concat([
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      chunk('IHDR', header),
      chunk('IDAT', zlib.deflateSync(rows)),
      chunk('IEND', new Uint8Array(0)),
    ]),
  );
}

/** Quads side by side in space, each mapped to the texture's columns `[u0, u1]`. */
function quadsPrimitive(
  document: Document,
  material: Material,
  spans: readonly (readonly [number, number])[],
): Primitive {
  const buffer = document.getRoot().listBuffers()[0] ?? null;
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  for (const [index, [u0, u1]] of spans.entries()) {
    const base = positions.length / 3;
    positions.push(index, 0, 0, index + 1, 0, 0, index + 1, 1, 0, index, 1, 0);
    uvs.push(u0, 1, u1, 1, u1, 0, u0, 0);
    indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }
  const accessor = (
    type: 'VEC2' | 'VEC3' | 'SCALAR',
    array: Float32Array<ArrayBuffer> | Uint16Array<ArrayBuffer>,
  ) => document.createAccessor().setType(type).setArray(array).setBuffer(buffer);
  return document
    .createPrimitive()
    .setMaterial(material)
    .setIndices(accessor('SCALAR', new Uint16Array(indices)))
    .setAttribute('POSITION', accessor('VEC3', new Float32Array(positions)))
    .setAttribute('TEXCOORD_0', accessor('VEC2', new Float32Array(uvs)));
}

function glassDocument(spans: readonly (readonly [number, number])[]) {
  const document = new Document();
  document.createBuffer();
  const albedo = document
    .createTexture('car_albedo')
    .setImage(halfGlassPng())
    .setMimeType('image/png');
  const material = document
    .createMaterial('car_hero')
    .setAlphaMode('BLEND')
    .setDoubleSided(true)
    .setBaseColorTexture(albedo);
  const mesh = document
    .createMesh('car_LOD0')
    .addPrimitive(quadsPrimitive(document, material, spans));
  const node = document.createNode('car_LOD0').setMesh(mesh);
  document.createScene('car').addChild(node);
  return { document, material, mesh };
}

function triangles(primitive: Primitive): number {
  return (primitive.getIndices()?.getCount() ?? 0) / 3;
}

describe('glass mask', () => {
  const image = { width: SIZE, height: SIZE, data: new Uint8Array(SIZE * SIZE * 4) };
  for (let x = 0; x < SIZE; x += 1) {
    for (let y = 0; y < SIZE; y += 1)
      image.data[(y * SIZE + x) * 4 + 3] = x >= GLASS_FROM ? 100 : 255;
  }
  const source = { image, factor: 1, repeatS: true, repeatT: true };
  // One triangle per span: (u0, 0), (u1, 0), (u1, 1).
  const mask = (spans: readonly (readonly [number, number])[], alpha?: number[]) => {
    const uvs = spans.flatMap(([u0, u1]) => [u0, 0, u1, 0, u1, 1]);
    const indices = spans.flatMap((_, index) => [index * 3, index * 3 + 1, index * 3 + 2]);
    return [...glassMask(indices, uvs, alpha, source)];
  };

  it('keeps triangles over solid texels out of the glass and puts glass ones in', () => {
    expect(mask([[0.15, 0.4]])).toEqual([0]);
    expect(mask([[0.7, 1]])).toEqual([1]);
  });

  it('counts glass within the margin of a triangle as under it', () => {
    // The triangle ends at texel 8.8; glass starts at texel 10, within the two texel margin.
    // (Spans start at 0.15: a repeating sampler reads across u = 0 into the glass columns.)
    expect(mask([[0.15, 0.55]])).toEqual([1]);
  });

  it('treats vertex alpha below the solid threshold as glass', () => {
    expect(mask([[0.15, 0.4]], [1, 0.5, 1])).toEqual([1]);
    expect(mask([[0.15, 0.4]], [1, 1, 1])).toEqual([0]);
  });

  it('reads a uniform material by its factor alone', () => {
    const plain = (factor: number) => [
      ...glassMask([0, 1, 2], undefined, undefined, {
        image: undefined,
        factor,
        repeatS: true,
        repeatT: true,
      }),
    ];
    expect(plain(1)).toEqual([0]);
    expect(plain(0.4)).toEqual([1]);
  });
});

describe('glass split', () => {
  it('moves solid triangles to an opaque copy of the material, ahead of the glass', () => {
    const { document, material, mesh } = glassDocument([
      [0.15, 0.4],
      [0.7, 1],
    ]);
    const result = splitGlass(document);
    expect(result).toEqual({ primitives: 1, solidTriangles: 2, glassTriangles: 2 });
    const [solid, glass] = mesh.listPrimitives();
    expect(mesh.listPrimitives()).toHaveLength(2);
    expect(solid?.getMaterial()?.getAlphaMode()).toBe('OPAQUE');
    expect(solid?.getMaterial()?.getName()).toBe(`car_hero${OPAQUE_SUFFIX}`);
    expect(solid?.getMaterial()?.getBaseColorTexture()).toBe(material.getBaseColorTexture());
    expect(solid?.getMaterial()?.getDoubleSided()).toBe(true);
    expect(glass?.getMaterial()).toBe(material);
    expect(solid !== undefined && triangles(solid)).toBe(2);
    expect(glass !== undefined && triangles(glass)).toBe(2);
    // The opaque part shares the vertex data.
    expect(solid?.getAttribute('POSITION')).toBe(glass?.getAttribute('POSITION'));
  });

  it('gives a primitive without glass the opaque copy whole', () => {
    const { document, mesh } = glassDocument([[0.15, 0.3]]);
    splitGlass(document);
    expect(mesh.listPrimitives()).toHaveLength(1);
    expect(mesh.listPrimitives()[0]?.getMaterial()?.getAlphaMode()).toBe('OPAQUE');
  });

  it('leaves an all glass primitive and opaque materials alone', () => {
    const { document, material, mesh } = glassDocument([[0.8, 1]]);
    expect(splitGlass(document)).toEqual({ primitives: 0, solidTriangles: 0, glassTriangles: 2 });
    expect(mesh.listPrimitives()[0]?.getMaterial()).toBe(material);
    const plain = createModelDocument({ slot: 'house', lods: 2 });
    expect(splitGlass(plain).primitives).toBe(0);
  });

  it('keeps triangles, levels, and node names through the whole optimization', async () => {
    const { document } = glassDocument([
      [0.15, 0.4],
      [0.7, 1],
      [0.2, 0.3],
    ]);
    const source = await createWriterIO().writeBinary(document);
    const io = await createIO();
    const optimized = await optimizeModel(io, source, { mode: 'png' });
    expect(optimized.stats.triangles).toBe(6);
    expect(optimized.stats.lods).toEqual({ LOD0: 6 });
    expect(optimized.stats.meshNodes).toEqual(['car_LOD0']);
    const written = await io.readBinary(optimized.bytes);
    const modes = written
      .getRoot()
      .listMeshes()[0]
      ?.listPrimitives()
      .map((primitive) => primitive.getMaterial()?.getAlphaMode());
    expect(modes).toEqual(['OPAQUE', 'BLEND']);
    expect(geometryStats(written).primitives).toBe(2);
  });

  it('tags the cache key of blended files only', async () => {
    const blended = await createWriterIO().writeBinary(glassDocument([[0, 1]]).document);
    const plain = await createWriterIO().writeBinary(createModelDocument({ slot: 'house' }));
    expect(glassCacheTag(blended)).toBe(`glass${GLASS_SPLIT_VERSION}`);
    expect(glassCacheTag(plain)).toBe('');
    expect(glassCacheTag(new Uint8Array(4))).toBe('');
  });
});
