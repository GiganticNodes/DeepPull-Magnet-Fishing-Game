import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { CUTOFF } from '../src/impostor/atlas.ts';
import { bakeImpostor } from '../src/impostor/bake.ts';
import {
  atlasToktxArguments,
  impostorFiles,
  runImpostors,
  type ImpostorContext,
} from '../src/impostor/impostors.ts';
import {
  BUILDING_VIEW_LAYOUT,
  TREE_VIEW_LAYOUT,
  atlasSize,
  impostorLayoutOf,
  frameBasis,
  projectToView,
  type Vec3,
  type ViewLayout,
} from '../src/impostor/layout.ts';
import { decodePng, encodePng } from '../src/impostor/png.ts';
import type { CommandRunner } from '../src/textures.ts';
import { createModelDocument, createWriterIO, makePng } from './fixtures.ts';

/** A small layout so the fixture bakes in milliseconds. */
const SMALL: ViewLayout = { azimuths: 4, elevations: [0, 45], frame: 16 };

function expectVec(actual: Vec3, expected: Vec3) {
  actual.forEach((value, index) => {
    expect(value).toBeCloseTo(expected[index] ?? NaN, 4);
  });
}

describe('impostor layout', () => {
  it('pins the tree views (the same numbers the game tests pin)', () => {
    expect(TREE_VIEW_LAYOUT).toEqual({ azimuths: 12, elevations: [0, 25, 50], frame: 256 });
    expect(atlasSize(TREE_VIEW_LAYOUT)).toEqual({ width: 3072, height: 768 });
    // Azimuth 1 of 12 at the 25 degree row.
    const basis = frameBasis(TREE_VIEW_LAYOUT, 1, 1);
    expectVec(basis.toward, [0.45315, 0.42262, 0.78489]);
    expectVec(basis.right, [0.86603, 0, -0.5]);
    expectVec(basis.up, [-0.21131, 0.90631, -0.366]);
    expect(() => frameBasis(TREE_VIEW_LAYOUT, 0, 3)).toThrow();
  });

  it('pins the building views: 16 around, three low rings, a 2048 x 384 atlas', () => {
    expect(BUILDING_VIEW_LAYOUT).toEqual({ azimuths: 16, elevations: [0, 20, 40], frame: 128 });
    expect(atlasSize(BUILDING_VIEW_LAYOUT)).toEqual({ width: 2048, height: 384 });
    // Views 22.5 degrees apart: azimuth 4 looks from +X, azimuth 8 from -Z.
    expectVec(frameBasis(BUILDING_VIEW_LAYOUT, 4, 0).toward, [1, 0, 0]);
    expectVec(frameBasis(BUILDING_VIEW_LAYOUT, 8, 0).toward, [0, 0, -1]);
    // The top ring looks down 40 degrees.
    expect(frameBasis(BUILDING_VIEW_LAYOUT, 0, 2).toward[1]).toBeCloseTo(
      Math.sin((40 * Math.PI) / 180),
      9,
    );
    // Views are powers of two, so no mip level box straddles two views.
    expect(Math.log2(BUILDING_VIEW_LAYOUT.frame) % 1).toBe(0);
  });

  it('bakes Town and landmark slots with the building views, every other slot with the tree views', () => {
    const groups = new Map<string, readonly string[]>([
      ['props', ['tree-broadleaf', 'bush']],
      ['town', ['house-1', 'museum']],
      ['landmarks', ['lighthouse']],
    ]);
    expect(impostorLayoutOf('house-1', groups)).toBe(BUILDING_VIEW_LAYOUT);
    expect(impostorLayoutOf('museum', groups)).toBe(BUILDING_VIEW_LAYOUT);
    expect(impostorLayoutOf('lighthouse', groups)).toBe(BUILDING_VIEW_LAYOUT);
    expect(impostorLayoutOf('tree-broadleaf', groups)).toBe(TREE_VIEW_LAYOUT);
    expect(impostorLayoutOf('unknown', groups)).toBe(TREE_VIEW_LAYOUT);
  });

  it('projects the sphere center to the middle of a view and its top to the top edge', () => {
    const center: Vec3 = [0, 4, 0];
    const basis = frameBasis(TREE_VIEW_LAYOUT, 0, 0);
    expect(projectToView(center, basis, center, 5)).toEqual({ u: 0.5, v: 0.5, depth: 0 });
    const top = projectToView([0, 9, 0], basis, center, 5);
    expect(top.u).toBeCloseTo(0.5, 9);
    expect(top.v).toBeCloseTo(0, 9);
    // Seen from +Z, +X lies to the right.
    expect(projectToView([5, 4, 0], basis, center, 5).u).toBeCloseTo(1, 9);
  });
});

describe('impostor PNG', () => {
  it('reads what it writes, and the PNGs of the fixtures', () => {
    const image = { width: 3, height: 2, data: new Uint8Array(24).map((_, index) => index * 10) };
    expect(decodePng(encodePng(image))).toEqual(image);
    const plain = decodePng(makePng(4, 4, [10, 20, 30, 40]));
    expect([plain.width, plain.height]).toEqual([4, 4]);
    expect(Array.from(plain.data.subarray(0, 4))).toEqual([10, 20, 30, 40]);
  });
});

describe('impostor bake', () => {
  it('pictures the model in every view, centered and covered, with its box and a mip chain', () => {
    const document = createModelDocument({ slot: 'tree-test', size: [2, 4, 2] });
    const bake = bakeImpostor(document, SMALL, 1);
    const { meta, levels } = bake;
    expect(meta).toMatchObject({
      azimuths: 4,
      elevations: [0, 45],
      frame: 16,
      width: 64,
      height: 32,
    });
    expect(meta.alphaCutoff).toBe(CUTOFF);
    expectVec(meta.min, [-1, 0, -1]);
    expectVec(meta.max, [1, 4, 1]);
    expectVec(meta.center, [0, 2, 0]);
    expect(meta.radius).toBeGreaterThanOrEqual(Math.hypot(1, 2, 1));
    // A full chain for the GPU, down to one texel: 64 x 32 halves six times.
    expect(levels.map((level) => [level.width, level.height])).toEqual([
      [64, 32],
      [32, 16],
      [16, 8],
      [8, 4],
      [4, 2],
      [2, 1],
      [1, 1],
    ]);
    const base = levels[0];
    if (base === undefined) throw new Error('No base level.');
    for (let row = 0; row < SMALL.elevations.length; row += 1) {
      for (let column = 0; column < SMALL.azimuths; column += 1) {
        // The middle texel of each view is the box, fully covered; a corner is empty.
        const middle = ((row * 16 + 8) * base.width + column * 16 + 8) * 4;
        const corner = (row * 16 * base.width + column * 16) * 4;
        expect(base.albedo[middle + 3]).toBeGreaterThan(0.99);
        expect(base.albedo[corner + 3]).toBeLessThan(0.01);
        // Normals are unit length where covered.
        const n = base.normal.subarray(middle, middle + 3);
        expect(Math.hypot(n[0] ?? 0, n[1] ?? 0, n[2] ?? 0)).toBeCloseTo(1, 2);
      }
    }
  });

  it('bakes no emissive atlas for a model that gives no light', () => {
    const bake = bakeImpostor(createModelDocument({ slot: 'house-test' }), SMALL, 1);
    expect(bake.emissive).toBeUndefined();
  });

  it('bakes the lit windows of an emissive material into their own atlas', () => {
    const document = createModelDocument({ slot: 'house-test', size: [2, 4, 2] });
    const glass = document
      .createTexture('house-test_emissive')
      .setImage(makePng(8, 8, [255, 200, 120, 255]))
      .setMimeType('image/png');
    for (const material of document.getRoot().listMaterials()) {
      material.setEmissiveFactor([1, 1, 1]).setEmissiveTexture(glass);
    }
    const bake = bakeImpostor(document, SMALL, 1);
    const emissive = bake.emissive;
    if (emissive === undefined) throw new Error('No emissive atlas.');
    // The same chain as the albedo, so the shader samples both with one set of coordinates.
    expect(emissive.map((level) => [level.width, level.height])).toEqual(
      bake.levels.map((level) => [level.width, level.height]),
    );
    const base = emissive[0];
    if (base === undefined) throw new Error('No base level.');
    const middle = (8 * base.width + 8) * 4;
    // The texture's warm color in linear light, with the view's coverage.
    expect(base.albedo[middle]).toBeCloseTo(1, 2);
    expect(base.albedo[middle + 1]).toBeCloseTo(0.578, 2);
    expect(base.albedo[middle + 2]).toBeCloseTo(0.188, 2);
    expect(base.albedo[middle + 3]).toBeGreaterThan(0.99);
  });

  it('bakes the same bytes every time', () => {
    const one = bakeImpostor(createModelDocument({ slot: 'tree-test' }), SMALL, 1);
    const two = bakeImpostor(createModelDocument({ slot: 'tree-test' }), SMALL, 1);
    expect(two.meta).toEqual(one.meta);
    expect(two.levels[0]?.albedo).toEqual(one.levels[0]?.albedo);
  });
});

describe('impostor step', () => {
  let directory: string;
  let out: string;

  beforeEach(async () => {
    directory = await mkdtemp(path.join(os.tmpdir(), 'deeppull-impostor-test-'));
    out = path.join(directory, 'public', 'assets');
  });

  afterEach(async () => {
    await rm(directory, { recursive: true, force: true });
  });

  /** A runner that writes a placeholder KTX2 for each encode and records its arguments. */
  function fakeRunner(calls: (readonly string[])[]): CommandRunner {
    return async (_command, args) => {
      calls.push(args);
      const output = args.find((argument) => argument.endsWith('.ktx2'));
      if (output === undefined) return { code: 1, stdout: '', stderr: 'no output' };
      await writeFile(output, new Uint8Array([0xab, 0x4b, 0x54, 0x58, args.length]));
      return { code: 0, stdout: '', stderr: '' };
    };
  }

  function context(
    calls: (readonly string[])[],
    previous: ImpostorContext['previous'],
  ): ImpostorContext {
    return {
      io: createWriterIO(),
      out,
      toktx: { path: 'toktx', version: 'v4.4.0' },
      runner: fakeRunner(calls),
      previous,
      force: false,
      shown: (file) => path.relative(directory, file).split(path.sep).join('/'),
      resolve: (shown) => path.join(directory, shown),
      log: () => undefined,
      layout: SMALL,
    };
  }

  it('encodes its own mip levels with toktx', () => {
    expect(atlasToktxArguments('color', 'a.ktx2', ['l0.png', 'l1.png'])).toEqual(
      expect.arrayContaining(['--t2', '--mipmap', 'a.ktx2', 'l0.png', 'l1.png']),
    );
    const args = atlasToktxArguments('data', 'n.ktx2', ['l0.png']);
    expect(args.slice(-2)).toEqual(['n.ktx2', 'l0.png']);
  });

  it('writes the JSON and both atlases, keeps them when nothing changed, and removes stale ones', async () => {
    const source = path.join(directory, 'tree-test.glb');
    await writeFile(
      source,
      await createWriterIO().writeBinary(createModelDocument({ slot: 'tree-test' })),
    );
    const calls: (readonly string[])[] = [];
    const first = await runImpostors([{ slot: 'tree-test', source }], context(calls, []));
    expect(first.errors).toEqual([]);
    expect(first.written).toBe(1);
    expect(calls).toHaveLength(2);
    const files = impostorFiles(out, 'tree-test');
    for (const file of [files.json, files.albedo, files.normal])
      expect(existsSync(file)).toBe(true);
    const json = JSON.parse(await readFile(files.json, 'utf8')) as Record<string, unknown>;
    // A model without light gets no emissive atlas.
    expect(json.emissive).toBeUndefined();
    expect(existsSync(files.emissive)).toBe(false);
    expect(json).toMatchObject({
      version: 1,
      slot: 'tree-test',
      albedo: 'tree-test-albedo.ktx2',
      normal: 'tree-test-normal.ktx2',
      width: 64,
      height: 32,
    });
    expect(first.entries[0]?.url).toBe('/assets/impostors/tree-test.json');

    // A second run with the same source and toolchain keeps the outputs.
    const again = await runImpostors(
      [{ slot: 'tree-test', source }],
      context(calls, first.entries),
    );
    expect(again.written).toBe(0);
    expect(calls).toHaveLength(2);
    expect(again.entries).toEqual(first.entries);

    // Without the slot its outputs go.
    const gone = await runImpostors([], context(calls, first.entries));
    expect(gone.removed).toHaveLength(3);
    for (const file of [files.json, files.albedo, files.normal])
      expect(existsSync(file)).toBe(false);
  });

  it('bakes each job with its own views and writes the emissive atlas of a lit model', async () => {
    const document = createModelDocument({ slot: 'house-test', size: [2, 4, 2] });
    for (const material of document.getRoot().listMaterials()) {
      material.setEmissiveFactor([0.5, 0.4, 0.2]);
    }
    const source = path.join(directory, 'house-test.glb');
    await writeFile(source, await createWriterIO().writeBinary(document));
    const calls: (readonly string[])[] = [];
    const wide: ViewLayout = { azimuths: 8, elevations: [0, 30], frame: 8 };
    const step = await runImpostors(
      [{ slot: 'house-test', source, layout: wide }],
      context(calls, []),
    );
    expect(step.errors).toEqual([]);
    // Albedo, normal, and emissive.
    expect(calls).toHaveLength(3);
    const files = impostorFiles(out, 'house-test');
    const json = JSON.parse(await readFile(files.json, 'utf8')) as Record<string, unknown>;
    expect(json).toMatchObject({
      azimuths: 8,
      elevations: [0, 30],
      frame: 8,
      width: 64,
      height: 16,
      emissive: 'house-test-emissive.ktx2',
    });
    expect(existsSync(files.emissive)).toBe(true);
    expect(step.entries[0]?.outputs).toHaveLength(4);
    expect(step.entries[0]?.outputSha256).toHaveLength(4);
    // Unchanged, all four are kept.
    const again = await runImpostors(
      [{ slot: 'house-test', source, layout: wide }],
      context(calls, step.entries),
    );
    expect(again.written).toBe(0);
    expect(again.entries).toEqual(step.entries);
  });

  it('reports a source it cannot bake without stopping', async () => {
    const step = await runImpostors(
      [{ slot: 'tree-test', source: path.join(directory, 'missing.glb') }],
      context([], []),
    );
    expect(step.errors).toHaveLength(1);
    expect(step.entries).toEqual([]);
  });
});
