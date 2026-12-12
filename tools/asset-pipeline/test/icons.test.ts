import path from 'node:path';

import * as gameData from '@deeppull/game-data';
import { describe, expect, it } from 'vitest';

import type { SourceAsset } from '../src/catalog.ts';
import { parseIconCommand } from '../src/icons/cli.ts';
import {
  DECAL_SCRIPT,
  RENDER_SCRIPT,
  findBlender,
  jobKey,
  reportKey,
  scriptOf,
} from '../src/icons/run.ts';
import {
  GROUP_CAMERAS,
  ICON_OVERRIDES,
  LAKE_CAMERAS,
  STICKER_CAMERA,
  STICKER_SHEET,
  iconFile,
  jobInputs,
  jobSizes,
  lakeIconId,
  paintIconId,
  planIcons,
  skinIconId,
  stickerIconId,
  type IconJob,
  type StickerCell,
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
  asset('C-247', 'direct-items', 'roman-mason-s-hammer'),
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
  { id: 'item-100', group: 'items', url: '' },
];

const SOURCE_OF_SLOT = new Map([
  ['starter-car', 'A-033'],
  ['pickup', 'B-087'],
  ['ambient-car-1', 'C-141'],
  ['magnet-class-1-level-3', 'A-039'],
  ['hazard-060', 'B-061'],
  ['duck', 'C-192'],
  ['tree-broadleaf', 'A-008'],
  ['item-100', 'C-247'],
]);

/** The sticker sheet's layout: every design but the duck. */
const STICKER_CELLS: StickerCell[] = [
  'anchor-ring',
  'magnet-sparks',
  'rusty-key',
  'treasure-chest',
  'crane-hook',
  'lake-wave',
  'gold-star-magnet',
].map((name, index) => ({ name, uv: [index / 8, 0, (index + 1) / 8, 0.5], aspect: 0.8 }));

function plan(missingFiles: readonly string[] = []) {
  return planIcons({
    source: SOURCE,
    slots: SLOTS,
    sourceOfSlot: SOURCE_OF_SLOT,
    assetsById: new Map(ASSETS.map((entry) => [entry.id, entry])),
    gameData,
    exists: (file) => !missingFiles.some((missing) => file.includes(missing)),
    placedAssets: () => ['B-075', 'Z-999'],
    stickerCells: () => STICKER_CELLS,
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

  it('applies an icon override over the group camera, with its hidden parts and light', () => {
    const job = byId(plan().jobs, 'item-100');
    if (job.kind !== 'model') throw new Error('A model job was expected.');
    const override = ICON_OVERRIDES['item-100'];
    expect(job.camera).toEqual({ ...GROUP_CAMERAS.items, ...override?.camera });
    expect(job.camera.roll).toBe(30);
    expect(job.camera.lens).toBe(GROUP_CAMERAS.items?.lens);
    expect(job.hide).toEqual(['_silt_LOD0']);
    expect(job.light).toEqual({ exposure: 1, rim: 3 });
    // Without an override a model keeps its group's view, no hidden parts, and no light lift.
    const car = byId(plan().jobs, 'starter-car');
    expect(car.kind === 'model' && car.hide).toBeUndefined();
    expect(car.kind === 'model' && car.light).toBeUndefined();
  });

  it('lays every long find of the overrides seen from above across the diagonal', () => {
    // A bar along X seen from elevation e at azimuth a runs at atan(sin e * tan a) on screen.
    for (const id of ['item-069', 'item-098', 'item-099']) {
      const camera = ICON_OVERRIDES[id]?.camera;
      if (camera?.azimuth === undefined || camera.elevation === undefined) {
        throw new Error(`${id} has no diagonal view.`);
      }
      const rad = Math.PI / 180;
      const slope =
        Math.atan(Math.sin(camera.elevation * rad) * Math.tan(Math.abs(camera.azimuth) * rad)) /
        rad;
      expect(Math.abs(slope - 45)).toBeLessThan(3);
    }
  });

  it('lists a slot without a source as missing, never as a job', () => {
    const { jobs, missing } = plan();
    expect(jobs.some((job) => job.id === 'item-001')).toBe(false);
    expect(missing.map((entry) => entry.id)).toContain('item-001');
  });

  it('draws every paint finish on the vehicle it is sold for and every skin on its magnet', () => {
    // The finishes were authored on the starter car: its sets lie at the top of the folder.
    const { jobs, missing } = plan([path.join('vehicle-paint-finish-metallic', 'starter-car')]);
    const paints = jobs.filter((job) => job.id.startsWith('paint-')).map((job) => job.id);
    expect(paints).toEqual([
      'paint-solid-color-starter-car',
      'paint-metallic-starter-car',
      'paint-pattern-starter-car',
      'paint-solid-color-pickup',
      'paint-metallic-pickup',
      'paint-pattern-pickup',
    ]);
    // The test catalog has no heavy truck or crane truck model.
    expect(missing.map((entry) => entry.id)).toContain('paint-metallic-crane-truck');
    const onCar = byId(jobs, 'paint-metallic-starter-car');
    expect(onCar.kind === 'model' && onCar.source).toBe(
      path.join(SOURCE, 'vehicles', 'starter-car', 'starter-car.glb'),
    );
    expect(onCar.kind === 'model' && onCar.camera).toEqual(GROUP_CAMERAS.vehicles);
    expect(onCar.kind === 'model' && onCar.textures?.albedo).toBe(
      path.join(
        SOURCE,
        'cosmetics',
        'vehicle-paint-finish-metallic',
        'vehicle-paint-finish-metallic_albedo.png',
      ),
    );
    const onPickup = byId(jobs, 'paint-metallic-pickup');
    expect(onPickup.kind === 'model' && onPickup.source).toBe(
      path.join(SOURCE, 'vehicles', 'pickup', 'pickup.glb'),
    );
    expect(onPickup.kind === 'model' && onPickup.textures?.albedo).toBe(
      path.join(
        SOURCE,
        'cosmetics',
        'vehicle-paint-finish-metallic',
        'pickup',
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

  it('draws every sticker from its own cell of the sticker sheet', () => {
    const { jobs, missing } = plan();
    const stickers = jobs.filter((job) => job.kind === 'decal');
    expect(stickers.map((job) => job.id)).toEqual([
      'sticker-anchor-ring',
      'sticker-magnet-sparks',
      'sticker-rusty-key',
      'sticker-treasure-chest',
      'sticker-crane-hook',
      'sticker-lake-wave',
      'sticker-gold-star-magnet',
    ]);
    const wave = byId(jobs, 'sticker-lake-wave');
    if (wave.kind !== 'decal') throw new Error('A decal job was expected.');
    expect(wave.uv).toEqual([5 / 8, 0, 6 / 8, 0.5]);
    expect(wave.camera).toEqual(STICKER_CAMERA);
    expect(wave.textures.albedo).toBe(
      path.join(SOURCE, 'cosmetics', STICKER_SHEET, `${STICKER_SHEET}_albedo.png`),
    );
    expect(jobInputs(wave)).toEqual([
      wave.textures.albedo,
      wave.textures.normal,
      wave.textures.orm,
    ]);
    // A design the sheet does not print is missing, never drawn from another cell.
    expect(missing.map((entry) => entry.id)).toContain('sticker-cheerful-duck');
  });

  it('reports every sticker as missing without the sheet', () => {
    const { jobs, missing } = plan([`${STICKER_SHEET}_layout.json`]);
    expect(jobs.some((job) => job.kind === 'decal')).toBe(false);
    expect(missing.filter((entry) => entry.id.startsWith('sticker-'))).toHaveLength(8);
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
    expect(paintIconId('Solid color paint (Heavy truck)')).toBe('paint-solid-color-heavy-truck');
    expect(paintIconId('Anchor Ring sticker')).toBeUndefined();
    expect(skinIconId('Diamond Plate')).toBe('skin-diamond-plate');
    expect(stickerIconId('Gold Star Magnet sticker')).toBe('sticker-gold-star-magnet');
    expect(stickerIconId('Neon')).toBeUndefined();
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
    const lit = { ...job, light: { exposure: 0.5 } };
    const rolled = { ...job, camera: { ...job.camera, roll: 20 } };
    expect(await jobKey(lit, 'script')).not.toBe(await jobKey(job, 'script'));
    expect(await jobKey(rolled, 'script')).not.toBe(await jobKey(job, 'script'));
    expect(jobInputs(job)).toEqual([job.source]);
  });

  it('keys a sticker on its cell and on the decal script', async () => {
    const job = byId(plan().jobs, 'sticker-rusty-key');
    if (job.kind !== 'decal') throw new Error('A decal job was expected.');
    const moved = { ...job, uv: [0, 0, 0.1, 0.1] as const };
    expect(await jobKey(moved, 'script')).not.toBe(await jobKey(job, 'script'));
    expect(scriptOf(job)).toBe(DECAL_SCRIPT);
    expect(scriptOf(byId(plan().jobs, 'starter-car'))).toBe(RENDER_SCRIPT);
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
