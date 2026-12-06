import path from 'node:path';

import * as gameData from '@deeppull/game-data';
import { describe, expect, it } from 'vitest';

import {
  paintFinishOf,
  planCosmeticTextures,
  setFile,
  skinOf,
  stickerFile,
  type CosmeticBase,
} from '../src/cosmetics/cosmetic-textures.ts';

const SOURCE = path.join('assets', 'asset for game');
const COSMETICS = path.join(SOURCE, 'cosmetics');

const VEHICLES: CosmeticBase[] = [
  { slot: 'starter-car', folder: 'starter-car' },
  { slot: 'pickup', folder: 'pickup-with-winch' },
  { slot: 'heavy-truck', folder: 'heavy-truck-with-hydraulic-winch' },
  { slot: 'crane-truck', folder: 'crane-truck' },
];

const MAGNETS: CosmeticBase[] = [
  { slot: 'magnet-class-1-level-3', folder: 'class-1-rope-magnet-level-3' },
  { slot: 'magnet-class-4-level-1', folder: 'class-4-crane-magnet-level-1' },
];

/** The base each top level set was authored on: the starter car and the class 1 level 3 magnet. */
function topBaseFolder(cosmeticFolder: string): string | undefined {
  if (cosmeticFolder.startsWith('vehicle-paint-finish-')) return 'starter-car';
  if (cosmeticFolder.startsWith('magnet-skin-')) return 'class-1-rope-magnet-level-3';
  return undefined;
}

/**
 * The files of a full Blender output: top level sets on the authoring bases, variant sets in
 * `<cosmetic>/<base folder>/` for every other base, a neon glow map, and the sticker sheet.
 */
function fullOutput(file: string): boolean {
  const relative = path.relative(COSMETICS, file).split(path.sep);
  if (relative[0] === 'vehicle-stickers-8-designs') return true;
  if (relative.length === 2) return !relative[1]?.endsWith('_emissive.png') || neonFile(relative);
  if (relative.length === 3) {
    const base = relative[1];
    const authored = base === 'starter-car' || base === 'class-1-rope-magnet-level-3';
    return !authored && (!relative[2]?.endsWith('_emissive.png') || neonFile(relative));
  }
  return false;
}

function neonFile(relative: readonly string[]): boolean {
  return relative[0] === 'magnet-skin-neon';
}

function plan(exists: (file: string) => boolean = fullOutput) {
  return planCosmeticTextures({
    source: SOURCE,
    cosmetics: gameData.COSMETICS,
    vehicles: VEHICLES,
    magnets: MAGNETS,
    exists,
    topBaseFolder,
  });
}

describe('planCosmeticTextures', () => {
  it('plans every paint on its own vehicle and every skin on every magnet', () => {
    const { sets, missing, stickers } = plan();
    expect(missing).toEqual([]);
    const paints = sets.filter((job) => job.kind === 'paint');
    expect(paints).toHaveLength(12);
    for (const vehicle of VEHICLES) {
      expect(paints.filter((job) => job.model === vehicle.slot).map((job) => job.set)).toEqual([
        'solid-color',
        'metallic',
        'pattern',
      ]);
    }
    const skins = sets.filter((job) => job.kind === 'skin');
    expect(skins).toHaveLength(4 * MAGNETS.length);
    expect(stickers?.layout).toBe(
      path.join(COSMETICS, 'vehicle-stickers-8-designs', 'vehicle-stickers-8-designs_layout.json'),
    );
  });

  it('reads the authoring base from the top of the folder and every other base from its own', () => {
    const { sets } = plan();
    const find = (kind: string, set: string, model: string) =>
      sets.find((job) => job.kind === kind && job.set === set && job.model === model);
    expect(find('paint', 'metallic', 'starter-car')?.sources.albedo).toBe(
      path.join(
        COSMETICS,
        'vehicle-paint-finish-metallic',
        'vehicle-paint-finish-metallic_albedo.png',
      ),
    );
    expect(find('paint', 'metallic', 'pickup')?.sources.orm).toBe(
      path.join(
        COSMETICS,
        'vehicle-paint-finish-metallic',
        'pickup-with-winch',
        'vehicle-paint-finish-metallic_orm.png',
      ),
    );
    // Only the lit skin carries a glow map.
    expect(find('skin', 'neon', 'magnet-class-4-level-1')?.sources.emissive).toBe(
      path.join(
        COSMETICS,
        'magnet-skin-neon',
        'class-4-crane-magnet-level-1',
        'magnet-skin-neon_emissive.png',
      ),
    );
    expect(find('skin', 'golden-magnet', 'magnet-class-1-level-3')?.sources.emissive).toBe(
      undefined,
    );
  });

  it('lists a base without its set as missing, never as a job', () => {
    const missingVariant = path.join('vehicle-paint-finish-pattern', 'crane-truck');
    const { sets, missing } = plan((file) => fullOutput(file) && !file.includes(missingVariant));
    expect(sets.some((job) => job.set === 'pattern' && job.model === 'crane-truck')).toBe(false);
    expect(missing.map((entry) => entry.id)).toEqual(['paint-pattern-crane-truck']);
  });

  it('never takes a top level set made on another base', () => {
    const { missing } = planCosmeticTextures({
      source: SOURCE,
      cosmetics: gameData.COSMETICS,
      vehicles: VEHICLES,
      magnets: MAGNETS,
      exists: (file) => !file.includes('pickup-with-winch'),
      topBaseFolder,
    });
    expect(missing.map((entry) => entry.id)).toEqual([
      'paint-solid-color-pickup',
      'paint-metallic-pickup',
      'paint-pattern-pickup',
    ]);
  });

  it('reports a missing sticker sheet', () => {
    const { stickers, missing } = plan(
      (file) => fullOutput(file) && !file.includes('vehicle-stickers-8-designs'),
    );
    expect(stickers).toBeUndefined();
    expect(missing.map((entry) => entry.id)).toEqual(['stickers']);
  });
});

describe('cosmetic names and files', () => {
  it('reads the finish and vehicle of a paint and the slug of a skin', () => {
    expect(paintFinishOf('Solid color paint (Heavy truck)')).toEqual({
      finish: 'solid-color',
      vehicle: 'heavy-truck',
    });
    expect(paintFinishOf('Neon')).toBeUndefined();
    expect(skinOf('Golden Magnet')).toBe('golden-magnet');
  });

  it('writes each map below the public cosmetics folder', () => {
    expect(setFile({ kind: 'paint', set: 'metallic', model: 'pickup' }, 'orm')).toBe(
      'cosmetics/paint/metallic/pickup-orm.ktx2',
    );
    expect(
      setFile({ kind: 'skin', set: 'neon', model: 'magnet-class-2-level-1' }, 'emissive'),
    ).toBe('cosmetics/skin/neon/magnet-class-2-level-1-emissive.ktx2');
    expect(stickerFile('albedo')).toBe('cosmetics/stickers/sheet-albedo.ktx2');
  });
});
