import { readFileSync } from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { IMPOSTOR_DATA_VERSION, parseImpostorData } from './impostor-data.ts';
import { IMPOSTOR_SLOTS, impostorSlotOf } from './manifest.ts';

const PUBLIC = path.resolve(import.meta.dirname, '..', '..', 'public');

const VALID = {
  version: IMPOSTOR_DATA_VERSION,
  slot: 'tree-conifer',
  azimuths: 12,
  elevations: [0, 25, 50],
  frame: 256,
  width: 3072,
  height: 768,
  center: [0.0555, 5.5, 0.0509],
  radius: 5.7823,
  min: [-2.7418, 0, -2.7369],
  max: [2.8528, 11, 2.8388],
  roughness: 0.849,
  alphaCutoff: 0.5,
  albedo: 'tree-conifer-albedo.ktx2',
  normal: 'tree-conifer-normal.ktx2',
};

describe('impostor data', () => {
  it('reads a baked impostor file', () => {
    const data = parseImpostorData(VALID, 'tree-conifer');
    expect(data).toMatchObject({ azimuths: 12, elevations: [0, 25, 50], frame: 256 });
    expect(data.min[1]).toBe(0);
    expect(data.albedo).toBe('tree-conifer-albedo.ktx2');
  });

  it('refuses a file that breaks the contract', () => {
    const broken: Record<string, unknown>[] = [
      { ...VALID, version: 2 },
      { ...VALID, azimuths: 0 },
      { ...VALID, elevations: [0, 20, 50] },
      { ...VALID, elevations: [] },
      { ...VALID, width: 3000 },
      { ...VALID, center: [0, 1] },
      { ...VALID, radius: -1 },
      { ...VALID, albedo: '../secret.png' },
    ];
    for (const json of broken) expect(() => parseImpostorData(json, 'tree-conifer')).toThrow();
    expect(() => parseImpostorData(VALID, 'tree-palm')).toThrow();
    expect(() => parseImpostorData(null, 'tree-conifer')).toThrow();
  });

  it('reads the optional atlas of the light a building emits', () => {
    expect(parseImpostorData(VALID, 'tree-conifer').emissive).toBeUndefined();
    const lit = parseImpostorData(
      { ...VALID, emissive: 'tree-conifer-emissive.ktx2' },
      'tree-conifer',
    );
    expect(lit.emissive).toBe('tree-conifer-emissive.ktx2');
    expect(() =>
      parseImpostorData({ ...VALID, emissive: '../windows.png' }, 'tree-conifer'),
    ).toThrow();
  });

  it('lists an impostor for each scattered tree and each building, next to its atlases', () => {
    expect(IMPOSTOR_SLOTS.map((slot) => slot.id)).toEqual([
      'tree-broadleaf',
      'tree-conifer',
      'tree-palm',
      'house-1',
      'house-2',
      'house-3',
      'house-4',
      'workshop-garage',
      'fuel-station',
      'scrap-shop',
      'museum',
      'lighthouse',
      'quarry-structures',
    ]);
    for (const slot of IMPOSTOR_SLOTS) {
      expect(slot.path).toBe(`/assets/impostors/${slot.id}.json`);
    }
    expect(impostorSlotOf('tree-conifer')?.id).toBe('tree-conifer');
    expect(impostorSlotOf('bush')).toBeUndefined();
  });

  it('matches the files the pipeline baked for every available slot', () => {
    for (const slot of IMPOSTOR_SLOTS.filter((entry) => entry.available)) {
      const file = path.join(PUBLIC, slot.path);
      const data = parseImpostorData(JSON.parse(readFileSync(file, 'utf8')), slot.id);
      // Trunk base on the ground of the model (a tree), the sphere around the whole model.
      if (slot.id.startsWith('tree-')) expect(data.min[1]).toBeCloseTo(0, 3);
      expect(data.radius).toBeGreaterThanOrEqual((data.max[1] - data.min[1]) / 2);
    }
  });
});
