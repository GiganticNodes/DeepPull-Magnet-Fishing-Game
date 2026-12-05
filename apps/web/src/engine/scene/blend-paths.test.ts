import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

/**
 * Every render path that draws a pipeline model draws its blended materials in passes
 * (`blend-passes.ts`): a vehicle's hero material is blended for its glass, and drawn without the
 * passes its body is an open, see-through cage. Placed entity trees go through
 * `splitBlendPasses`; instanced copies through `InstanceBatch`, which applies `blendPasses` to
 * every part. This test reads the sources, so a new path that places a model or draws baked
 * model meshes another way fails here until it uses one of the two.
 */

const SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

/**
 * Files that instantiate a model only to measure or bake it and destroy the copy again: they
 * draw nothing themselves. Each entry says why.
 */
const PROBES: Readonly<Record<string, string>> = {
  'assets/model-levels.ts': 'bakes the levels for instancing (drawn by InstanceBatch)',
  'entities/traffic/occupant-bake.ts':
    'poses and bakes seated drivers for instancing (drawn by InstanceBatch in car-occupants.ts)',
  'scenes/museum/MuseumHall.tsx': 'bakes the levels for LevelInstances (InstanceBatch)',
  'scenes/world/solid-colliders.ts': 'reads the triangles for colliders',
};

/** Files that hand baked model meshes to a drawing path. */
const BAKERS = /\b(?:modelLevels|loadedModelLevels|useSlotMesh|meshOf)\(/;

function sources(dir: string): string[] {
  const found: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) found.push(...sources(full));
    else if (/\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name)) found.push(full);
  }
  return found;
}

const files = sources(SRC).map((file) => ({
  name: path.relative(SRC, file).split(path.sep).join('/'),
  text: readFileSync(file, 'utf8'),
}));

describe('blended pipeline materials on every render path', () => {
  it('finds the sources', () => {
    expect(files.some((file) => file.name === 'assets/ModelSlot.tsx')).toBe(true);
  });

  it('splits the blend passes of every placed model that is drawn', () => {
    const skipping = files
      .filter((file) => file.text.includes('.instantiateRenderEntity('))
      .filter((file) => !(file.name in PROBES) && !file.text.includes('splitBlendPasses('))
      .map((file) => file.name);
    expect(skipping).toEqual([]);
  });

  it('draws baked model meshes only through instance batches or split entities', () => {
    const skipping = files
      .filter((file) => BAKERS.test(file.text) && file.text.includes('new MeshInstance('))
      .filter((file) => !file.text.includes('splitBlendPasses('))
      .map((file) => file.name);
    expect(skipping).toEqual([]);
  });

  it('gives instance batches the passes of every part', () => {
    const batch = files.find((file) => file.name === 'engine/scene/instance-batch.ts');
    expect(batch?.text).toMatch(/blendPasses\(material\)/);
  });

  it('lists only probes that still instantiate models', () => {
    for (const name of Object.keys(PROBES)) {
      const file = files.find((each) => each.name === name);
      expect(file?.text, name).toContain('.instantiateRenderEntity(');
    }
  });
});
