import path from 'node:path';

import * as gameData from '@deeppull/game-data';
import { describe, expect, it } from 'vitest';

import type { SourceAsset } from '../src/catalog.ts';
import { parseIconCommand } from '../src/icons/cli.ts';
import { findBlender, jobKey, reportKey } from '../src/icons/run.ts';
import {
  GROUP_CAMERAS,
  LAKE_CAMERAS,
  iconFile,
  jobInputs,
  jobSizes,
  lakeIconId,
  paintIconId,
  planIcons,
  skinIconId,
  type IconJob,
} from '../src/icons/subjects.ts';
import { webpSize } from '../src/icons/webp.ts';
import type { ModelSlotRef } from '../src/web-manifest.ts';

const SOURCE = path.join('src-root');

function asset(id: string, category: string, slug: string): SourceAsset {
  return { id, title: slug, category, slug };
}

const ASSETS = [
  asset('A-033', 'vehicles', 'starter-car'),
  asset('B-087', 'vehicles', 'pickup'),
  asset('C-141', 'ambient-vehicles', 'ambient-car-1'),
  asset('A-039', 'magnets-and-lines', 'class-1-rope-magnet-level-3'),
  asset('B-061', 'hazards', 'old-grenade'),
  asset('C-192', 'animals', 'duck'),
  asset('A-008', 'vegetation-and-props', 'tree-broadleaf'),
  asset('B-075', 'vegetation-and-props', 'pine-tree'),
];

const SLOTS: ModelSlotRef[] = [
  { id: 'starter-car', group: 'vehicles', url: '' },
  { id: 'pickup', group: 'vehicles', url: '' },
  { id: 'ambient-car-1', group: 'vehicles', url: '' },
  { id: 'magnet-class-1-level-3', group: 'magnets', url: '' },
  { id: 'hazard-060', group: 'hazards', url: '' },
  { id: 'duck', group: 'animals', url: '' },
  { id: 'tree-broadleaf', group: 'props', url: '' },
  { id: 'item-001', group: 'items', url: '' },
];

const SOURCE_OF_SLOT = new Map([
  ['starter-car', 'A-033'],
  ['pickup', 'B-087'],
  ['ambient-car-1', 'C-141'],
  ['magnet-class-1-level-3', 'A-039'],
  ['hazard-060', 'B-061'],
  ['duck', 'C-192'],
  ['tree-broadleaf', 'A-008'],
]);

function plan(missingFiles: readonly string[] = []) {
  return planIcons({
    source: SOURCE,
    slots: SLOTS,
    sourceOfSlot: SOURCE_OF_SLOT,
    assetsById: new Map(ASSETS.map((entry) => [entry.id, entry])),
    gameData,
    exists: (file) => !missingFiles.some((missing) => file.includes(missing)),
    placedAssets: () => ['B-075', 'Z-999'],
  });
}

function byId(jobs: readonly IconJob[], id: string): IconJob {
  const job = jobs.find((candidate) => candidate.id === id);
  if (job === undefined) throw new Error(`No job ${id}.`);
  return job;
}

describe('planIcons', () => {
  it('draws the listed groups only: no road traffic, no props', () => {
    const ids = plan().jobs.map((job) => job.id);
    expect(ids).toContain('starter-car');
    expect(ids).toContain('duck');
    expect(ids).not.toContain('ambient-car-1');
    expect(ids).not.toContain('tree-broadleaf');
  });

  it('frames each group with its own camera and keeps hazards armed and animals posed', () => {
    const { jobs } = plan();
    const car = byId(jobs, 'starter-car');
    expect(car.kind === 'model' && car.camera).toEqual(GROUP_CAMERAS.vehicles);
    const hazard = byId(jobs, 'hazard-060');
    expect(hazard.kind === 'model' && hazard.hide).toEqual(['_defused']);
    const duck = byId(jobs, 'duck');
    expect(duck.kind === 'model' && duck.pose).toBe('idle');
    expect(jobSizes(car)).toEqual([
      { width: 256, height: 256 },
      { width: 128, height: 128 },
    ]);
  });

  it('lists a slot without a source as missing, never as a job', () => {
    const { jobs, missing } = plan();
    expect(jobs.some((job) => job.id === 'item-001')).toBe(false);
    expect(missing.map((entry) => entry.id)).toContain('item-001');
  });

  it('draws one picture per paint finish on the starter car and per skin on its magnet', () => {
    const { jobs } = plan();
    const paints = jobs.filter((job) => job.id.startsWith('paint-')).map((job) => job.id);
    expect(paints).toEqual(['paint-solid-color', 'paint-metallic', 'paint-pattern']);
    const metallic = byId(jobs, 'paint-metallic');
    expect(metallic.kind === 'model' && metallic.source).toBe(
      path.join(SOURCE, 'vehicles', 'starter-car', 'starter-car.glb'),
    );
    expect(metallic.kind === 'model' && metallic.textures?.albedo).toBe(
      path.join(
        SOURCE,
        'cosmetics',
        'vehicle-paint-finish-metallic',
        'vehicle-paint-finish-metallic_albedo.png',
      ),
    );
    const skins = jobs.filter((job) => job.id.startsWith('skin-')).map((job) => job.id);
    expect(skins).toEqual([
      'skin-rusty-gold',
      'skin-neon',
      'skin-diamond-plate',
      'skin-golden-magnet',
    ]);
  });

  it('draws every lake as a wide view with the parts its layout places', () => {
    const { jobs } = plan();
    for (const lake of gameData.LAKES) {
      const slug = gameData.lakeLocationSlug(lake.id);
      const job = byId(jobs, lakeIconId(slug));
      expect(job.kind).toBe('lake');
      expect(job.size).toEqual([256, 192]);
      if (job.kind === 'lake') {
        expect(job.camera).toEqual(LAKE_CAMERAS[slug]);
        // Placed assets the manifest does not know are left out.
        expect(Object.keys(job.parts)).toEqual(['B-075']);
      }
    }
  });

  it('reports a lake without its ground as missing', () => {
    const { missing } = plan([path.join('water-scenes', 'city-river', 'city-river.glb')]);
    expect(missing.map((entry) => entry.id)).toContain('lake-city-river');
  });
});

describe('icon ids', () => {
  it('names finishes and skins from the game data names', () => {
    expect(paintIconId('Solid color paint (Heavy truck)')).toBe('paint-solid-color');
    expect(paintIconId('Anchor sticker')).toBeUndefined();
    expect(skinIconId('Diamond Plate')).toBe('skin-diamond-plate');
    expect(iconFile('icons', { group: 'items', id: 'item-007' }, 128)).toBe(
      path.join('icons', 'items', 'item-007-128.webp'),
    );
  });
});

describe('jobKey', () => {
  it('changes with the camera and stays without path changes', async () => {
    const job = byId(plan().jobs, 'starter-car');
    if (job.kind !== 'model') throw new Error('A model job was expected.');
    const moved = { ...job, source: path.join('elsewhere', 'starter-car.glb') };
    const turned = { ...job, camera: { ...job.camera, azimuth: 10 } };
    // Neither file exists: equal (missing) inputs, so only the shape counts.
    expect(await jobKey(moved, 'script')).toBe(await jobKey(job, 'script'));
    expect(await jobKey(turned, 'script')).not.toBe(await jobKey(job, 'script'));
    expect(await jobKey(job, 'other script')).not.toBe(await jobKey(job, 'script'));
    expect(jobInputs(job)).toEqual([job.source]);
  });
});

describe('reportKey', () => {
  it('takes the new key only for an icon drawn in this run', () => {
    expect(reportKey(true, 'new', 'old')).toBe('new');
    // Left out by --only, or not stale: the report keeps what the pictures were drawn from.
    expect(reportKey(false, 'new', 'old')).toBe('old');
    expect(reportKey(false, 'new', undefined)).toBe('');
  });
});

describe('webpSize', () => {
  const riff = (chunk: string, body: number[]) => {
    const bytes = new Uint8Array(30);
    const ascii = new TextEncoder();
    bytes.set(ascii.encode('RIFF'), 0);
    bytes.set(ascii.encode('WEBP'), 8);
    bytes.set(ascii.encode(chunk), 12);
    bytes.set(body, 20);
    return bytes;
  };

  it('reads the canvas of an extended file', () => {
    const bytes = riff('VP8X', [0, 0, 0, 0, 255, 0, 0, 191, 0, 0]);
    expect(webpSize(bytes)).toEqual({ width: 256, height: 192 });
  });

  it('reads lossless and lossy headers', () => {
    // Lossless: 14 bits of width - 1 (127), then 14 bits of height - 1 (127).
    const bits = 127 | (127 << 14);
    const lossless = riff('VP8L', [0x2f, bits & 255, (bits >> 8) & 255, (bits >> 16) & 255, 0]);
    expect(webpSize(lossless)).toEqual({ width: 128, height: 128 });
    const lossy = riff('VP8 ', [0, 0, 0, 0x9d, 0x01, 0x2a, 128, 0, 128, 0]);
    expect(webpSize(lossy)).toEqual({ width: 128, height: 128 });
  });

  it('refuses anything else', () => {
    expect(webpSize(new Uint8Array(40))).toBeUndefined();
  });
});

describe('the icons command', () => {
  it('reads its options, with paths from the caller folder', () => {
    const command = parseIconCommand(
      ['--', '--only', 'duck, pickup', '--force', '--blender', 'b/blender.exe'],
      { INIT_CWD: path.resolve('caller') },
      path.resolve('elsewhere'),
    );
    expect(command.kind).toBe('run');
    if (command.kind !== 'run') return;
    expect(command.options.only).toEqual(['duck', 'pickup']);
    expect(command.options.force).toBe(true);
    expect(command.options.blender).toBe(path.resolve('caller', 'b', 'blender.exe'));
    expect(command.options.manifest.endsWith(path.join('assets', 'icons.generated.json'))).toBe(
      true,
    );
  });

  it('refuses an unknown option', () => {
    expect(parseIconCommand(['--size', '64'], {}, '.').kind).toBe('error');
  });

  it('takes Blender from the option, then BLENDER_PATH', () => {
    expect(findBlender('x/blender', { BLENDER_PATH: 'y' })).toBe('x/blender');
    expect(findBlender(undefined, { BLENDER_PATH: 'y/blender' })).toBe('y/blender');
  });
});
