import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import * as gameData from '@deeppull/game-data';
import type { ShippedLocation } from '@deeppull/game-data';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { runPipeline, type AvailableModels } from '../src/build.ts';
import { formatJson } from '../src/files.ts';
import { OPEN_SKY_METERS } from '../src/location-measure.ts';
import type { PipelineOptions } from '../src/options.ts';
import { DEFAULT_PATHS } from '../src/paths.ts';
import type { PipelineReport } from '../src/report.ts';
import { createModelGlb, type ModelOptions } from './fixtures.ts';

let root: string;
let lines: string[];

function options(overrides: Partial<PipelineOptions> = {}): PipelineOptions {
  return {
    source: path.join(root, 'source'),
    sourceExplicit: false,
    generationManifest: path.join(root, 'generation-manifest.json'),
    webManifest: DEFAULT_PATHS.webManifest,
    out: path.join(root, 'public', 'assets'),
    available: path.join(root, 'available-models.generated.json'),
    report: path.join(root, 'asset-report.json'),
    textureMode: 'auto',
    toktx: undefined,
    force: false,
    dryRun: false,
    ...overrides,
  };
}

async function run(overrides: Partial<PipelineOptions> = {}) {
  lines = [];
  const log = (line: string) => {
    lines.push(line);
  };
  return runPipeline(options(overrides), {
    gameData,
    env: { PATH: '' },
    log,
    warn: log,
    displayRoot: root,
  });
}

const ITEMS = [
  {
    id: 'A-001',
    title: 'Village Pond jetty',
    folder: 'terrain-and-environment/village-pond-jetty',
  },
  {
    id: 'A-011',
    title: 'Reed and cattail clump',
    folder: 'vegetation-and-props/reed-and-cattail-clump',
  },
  {
    id: 'A-012',
    title: 'Lily pads with flower',
    folder: 'vegetation-and-props/lily-pads-with-flower',
  },
  { id: 'A-047', title: 'Bottle Caps (code 1)', folder: 'direct-items/bottle-caps' },
  { id: 'B-137', title: 'Old Grenade (code 58)', folder: 'hazards/old-grenade' },
  { id: 'C-192', title: 'Duck', folder: 'animals/duck' },
  // An asset no mapping entry covers (C-204 is the counter scale in the real manifest).
  { id: 'C-999', title: 'Statue', folder: 'vegetation-and-props/statue' },
];

async function writeModel(folder: string, model: Partial<ModelOptions> = {}) {
  const slug = path.basename(folder);
  const directory = path.join(root, 'source', ...folder.split('/'));
  await mkdir(directory, { recursive: true });
  await writeFile(
    path.join(directory, `${slug}.glb`),
    await createModelGlb({ slot: slug, ...model }),
  );
}

function layout(placements: Record<string, unknown>[]) {
  return {
    location: 'village-pond',
    lakeId: 1,
    frame: 'lake-site',
    units: 'm',
    ground: 'village-pond',
    water: {
      level: -0.5,
      outline: [
        [-30, -30],
        [30, -30],
        [30, 30],
        [-30, 30],
      ],
    },
    fishingSpot: { across: 0, toward: -20 },
    placements,
  };
}

const PLACEMENTS = [
  {
    asset: 'A-001',
    slug: 'village-pond-jetty',
    across: -5,
    up: -1.37,
    toward: -21.12,
    rotationY: 3.1416,
    scale: 1,
    note: 'jetty',
  },
  {
    asset: 'A-011',
    slug: 'reed-and-cattail-clump',
    across: 20,
    up: -0.4,
    toward: 19,
    rotationY: 0.5,
    scale: 1,
  },
];

async function writeLocation(placements: Record<string, unknown>[] = PLACEMENTS) {
  const directory = path.join(root, 'source', 'water-scenes', 'village-pond');
  await mkdir(directory, { recursive: true });
  await writeFile(
    path.join(directory, 'village-pond.glb'),
    await createModelGlb({ slot: 'village-pond', size: [150, 1, 150] }),
  );
  await writeFile(path.join(directory, 'layout.json'), JSON.stringify(layout(placements)));
}

async function readJson<T>(file: string): Promise<T> {
  return JSON.parse(await readFile(file, 'utf8')) as T;
}

async function writeGenerationManifest(items: readonly (typeof ITEMS)[number][]) {
  await writeFile(
    path.join(root, 'generation-manifest.json'),
    JSON.stringify({
      items: items.map((item) => ({
        id: item.id,
        title: `${item.id} ${item.title}`,
        file: `assets-src/reference/${item.folder}.png`,
      })),
    }),
  );
}

const BRIDGE = {
  id: 'A-003',
  title: 'Old weight limited pond bridge',
  folder: 'terrain-and-environment/old-weight-limited-pond-bridge',
};

/** Bridge Creek: a flat ground at height 0 and the bridge on the middle of the span. */
async function writeBridgeCreek() {
  await writeGenerationManifest([...ITEMS, BRIDGE]);
  await writeModel(BRIDGE.folder, { size: [3.5, 1.39, 12] });
  const directory = path.join(root, 'source', 'water-scenes', 'bridge-creek');
  await mkdir(directory, { recursive: true });
  await writeFile(
    path.join(directory, 'bridge-creek.glb'),
    await createModelGlb({ slot: 'bridge-creek', size: [150, 0.01, 150] }),
  );
  await writeFile(
    path.join(directory, 'layout.json'),
    JSON.stringify({
      location: 'bridge-creek',
      lakeId: null,
      frame: 'bridge-span',
      units: 'm',
      ground: 'bridge-creek',
      water: {
        level: -0.78,
        outline: [
          [-74, -2],
          [74, -2],
          [74, 2],
          [-74, 2],
        ],
      },
      span: { roadMeters: [372, 412], middleMeters: 392 },
      placements: [
        {
          asset: 'A-003',
          slug: 'old-weight-limited-pond-bridge',
          across: 0,
          up: 0,
          toward: 0,
          rotationY: 0,
          scale: 1,
        },
      ],
    }),
  );
}

beforeEach(async () => {
  root = await mkdtemp(path.join(os.tmpdir(), 'deeppull-pipeline-'));
  await writeGenerationManifest(ITEMS);
  await writeModel('terrain-and-environment/village-pond-jetty', { translation: [0, 0, 1] });
  await writeModel('vegetation-and-props/reed-and-cattail-clump', { texture: false });
  await writeModel('vegetation-and-props/lily-pads-with-flower');
  await writeModel('direct-items/bottle-caps', { size: [0.1, 0.02, 0.1], lods: 1 });
  await writeModel('animals/duck', { skinned: true, lods: 3, size: [0.4, 0.38, 0.6] });
  await writeModel('vegetation-and-props/statue');
  await mkdir(path.join(root, 'source', 'hazards', 'old-grenade'), { recursive: true });
  await writeModel('misc/thing');
  await writeLocation();
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

describe('runPipeline', () => {
  it('writes the slot models, the location parts and ground, the location JSON, and the lists', async () => {
    const result = await run();
    expect(result.exitCode).toBe(0);
    const out = path.join(root, 'public', 'assets');
    for (const file of [
      'models/landmarks/jetty-village-pond.glb',
      'models/animals/duck.glb',
      'models/items/item-001.glb',
      'models/locations/parts/reed-and-cattail-clump.glb',
      'models/locations/village-pond.glb',
      'locations/village-pond.json',
    ]) {
      expect(existsSync(path.join(out, ...file.split('/'))), file).toBe(true);
    }
    // A no slot asset that no location places does not ship.
    expect(
      existsSync(path.join(out, 'models', 'locations', 'parts', 'lily-pads-with-flower.glb')),
    ).toBe(false);

    const available = await readJson<AvailableModels>(
      path.join(root, 'available-models.generated.json'),
    );
    expect(available.models).toEqual(['duck', 'item-001', 'jetty-village-pond']);
    expect(available.locations).toEqual(['village-pond']);

    const location = await readJson<ShippedLocation>(
      path.join(out, 'locations', 'village-pond.json'),
    );
    expect(location.groundModel).toBe('/assets/models/locations/village-pond.glb');
    expect(location.fishingSpot).toEqual({ across: 0, toward: -20, up: 0 });
    expect(location.river).toBeNull();
    expect(location.span).toBeNull();
    expect(location.creek).toBeNull();
    expect(
      location.placements.map((placement) => [placement.asset, placement.slot, placement.model]),
    ).toEqual([
      ['A-001', 'jetty-village-pond', '/assets/models/landmarks/jetty-village-pond.glb'],
      ['A-011', null, '/assets/models/locations/parts/reed-and-cattail-clump.glb'],
    ]);
    expect(location.placements[0]).not.toHaveProperty('note');

    const report = await readJson<PipelineReport>(path.join(root, 'asset-report.json'));
    expect(report.models.map((model) => model.output)).toEqual([
      'public/assets/models/animals/duck.glb',
      'public/assets/models/items/item-001.glb',
      'public/assets/models/landmarks/jetty-village-pond.glb',
      'public/assets/models/locations/parts/reed-and-cattail-clump.glb',
      'public/assets/models/locations/village-pond.glb',
    ]);
    const duck = report.models.find((model) => model.asset === 'C-192');
    expect(duck).toMatchObject({
      kind: 'slot',
      slot: 'duck',
      group: 'animals',
      textureMode: 'png',
      animations: ['walk'],
    });
    expect(duck?.trianglesPerLod).toEqual({ LOD0: 12, LOD1: 12, LOD2: 12 });
    expect(report.models.find((model) => model.asset === 'A-011')?.textureMode).toBe('none');
    expect(report.textures).toMatchObject({ requested: 'auto', used: 'png' });
    expect(report.payload.files).toBe(5);
    expect(report.payload.withinBudget).toBe(true);
    expect(report.unmapped.slotsNotBuilt).toEqual([
      { slot: 'hazard-058', asset: 'B-137', folder: 'hazards/old-grenade' },
    ]);
    expect(report.unmapped.unknownFolders).toEqual(['misc/thing']);
    expect(report.unmapped.locationsNotBuilt).toEqual([
      'forest-lake',
      'city-river',
      'quarry-lake',
      'bridge-creek',
    ]);
    expect(
      report.unmapped.assets.find((asset) => asset.asset === 'A-011')?.shippedAsLocationPart,
    ).toBe(true);
    expect(report.unmapped.assets.find((asset) => asset.asset === 'C-999')?.reason).toMatch(
      /No mapping entry/,
    );
    expect(report.unmapped.slots.map((slot) => slot.slot)).toContain('tree-palm');
    expect(report.errors).toEqual([]);
    expect(lines.some((line) => line.includes('toktx was not found'))).toBe(true);

    // Every generated JSON is already in the repository's Prettier style.
    for (const file of [
      path.join(root, 'asset-report.json'),
      path.join(out, 'locations', 'village-pond.json'),
    ]) {
      const text = await readFile(file, 'utf8');
      expect(await formatJson(JSON.parse(text))).toBe(text);
    }
  });

  it('skips unchanged files on the next run and rebuilds them with --force', async () => {
    await run();
    const second = await run();
    expect(second.exitCode).toBe(0);
    expect(lines.some((line) => line.includes('written 0, unchanged 5'))).toBe(true);
    await run({ force: true });
    expect(lines.some((line) => line.includes('written 5, unchanged 0'))).toBe(true);
  });

  it('removes the outputs whose source is gone', async () => {
    await run();
    await rm(path.join(root, 'source', 'animals', 'duck'), { recursive: true });
    const result = await run();
    expect(result.report?.removed).toEqual(['public/assets/models/animals/duck.glb']);
    expect(existsSync(path.join(root, 'public', 'assets', 'models', 'animals', 'duck.glb'))).toBe(
      false,
    );
    const available = await readJson<AvailableModels>(
      path.join(root, 'available-models.generated.json'),
    );
    expect(available.models).toEqual(['item-001', 'jetty-village-pond']);
  });

  it('keeps the shipped location when its layout breaks the contract, and fails the run', async () => {
    await run();
    const out = path.join(root, 'public', 'assets');
    const json = path.join(out, 'locations', 'village-pond.json');
    const shippedBefore = await readFile(json, 'utf8');
    await writeLocation([{ ...PLACEMENTS[0], scale: 2 }]);
    const result = await run();
    expect(result.exitCode).toBe(1);
    expect(result.report?.errors.some((error) => error.includes('placements[0].scale'))).toBe(true);
    // The JSON, the ground, and the part it names stay as the previous run wrote them.
    expect(await readFile(json, 'utf8')).toBe(shippedBefore);
    for (const file of [
      'models/locations/village-pond.glb',
      'models/locations/parts/reed-and-cattail-clump.glb',
    ]) {
      expect(existsSync(path.join(out, ...file.split('/'))), file).toBe(true);
    }
    expect(result.report?.locations[0]?.output).toBe('public/assets/locations/village-pond.json');
    expect(result.report?.removed).toEqual([]);
    expect(result.report?.kept).toEqual([
      'public/assets/locations/village-pond.json',
      'public/assets/models/locations/parts/reed-and-cattail-clump.glb',
      'public/assets/models/locations/village-pond.glb',
    ]);
    const available = await readJson<AvailableModels>(
      path.join(root, 'available-models.generated.json'),
    );
    expect(available.locations).toEqual(['village-pond']);
    // Fixed again, it is written from the layout as usual.
    await writeLocation();
    const fixed = await run();
    expect(fixed.exitCode).toBe(0);
    expect(fixed.report?.kept).toEqual([]);
  });

  it('ships nothing for a location that never had a valid layout', async () => {
    await writeLocation([{ ...PLACEMENTS[0], scale: 2 }]);
    const result = await run();
    expect(result.exitCode).toBe(1);
    expect(existsSync(path.join(root, 'public', 'assets', 'locations', 'village-pond.json'))).toBe(
      false,
    );
    expect(
      existsSync(path.join(root, 'public', 'assets', 'models', 'locations', 'village-pond.glb')),
    ).toBe(false);
    expect(result.report?.locations[0]?.output).toBeNull();
  });

  it('keeps the previous file and its slot when an optimization fails', async () => {
    await run();
    const duck = path.join(root, 'public', 'assets', 'models', 'animals', 'duck.glb');
    const before = await readFile(duck);
    await writeFile(
      path.join(root, 'source', 'animals', 'duck', 'duck.glb'),
      new TextEncoder().encode('not a GLB'),
    );
    const result = await run();
    expect(result.exitCode).toBe(1);
    expect(result.report?.errors.some((error) => error.startsWith('C-192'))).toBe(true);
    expect(Buffer.compare(await readFile(duck), before)).toBe(0);
    expect(result.report?.kept).toEqual(['public/assets/models/animals/duck.glb']);
    expect(result.report?.removed).toEqual([]);
    expect(result.report?.models.find((model) => model.asset === 'C-192')?.output).toBe(
      'public/assets/models/animals/duck.glb',
    );
    const available = await readJson<AvailableModels>(
      path.join(root, 'available-models.generated.json'),
    );
    expect(available.models).toContain('duck');
    expect(lines.some((line) => line.includes('the file of the previous run stays'))).toBe(true);
  });

  it('refuses a person or animal model of the wrong size and keeps the previous file', async () => {
    await run();
    const duck = path.join(root, 'public', 'assets', 'models', 'animals', 'duck.glb');
    const before = await readFile(duck);
    // A duck as tall as a dog.
    await writeModel('animals/duck', { skinned: true, lods: 3, size: [0.4, 0.9, 0.6] });
    const result = await run();
    expect(result.exitCode).toBe(1);
    expect(
      result.report?.errors.some(
        (error) => error.startsWith('C-192') && error.includes('duck stands 0.900 m tall'),
      ),
    ).toBe(true);
    expect(Buffer.compare(await readFile(duck), before)).toBe(0);
  });

  it('ships Bridge Creek with the road profile over its span and the creek ends it measured', async () => {
    await writeBridgeCreek();
    const result = await run();
    expect(result.report?.errors).toEqual([]);
    expect(result.exitCode).toBe(0);
    const creek = await readJson<ShippedLocation>(
      path.join(root, 'public', 'assets', 'locations', 'bridge-creek.json'),
    );
    expect(gameData.parseShippedLocation(creek, 'bridge-creek').issues).toEqual([]);
    // 40 m of span in steps of 0.5 m, from toward -20 to 20.
    expect(creek.span?.profile).toHaveLength(81);
    expect(creek.span?.profile[0]).toEqual([-20, 0]);
    expect(creek.span?.profile.at(-1)).toEqual([20, 0]);
    expect(creek.span?.roadMeters).toEqual([372, 412]);
    // The roadway through the bridge: the test's bridge is a plain 3.5 x 12 m slab.
    expect(creek.span?.clearance).toEqual({
      deckTop: 1.39,
      width: 3.5,
      height: OPEN_SKY_METERS,
      from: -6,
      to: 6,
    });
    // 10 m across the creek in steps of 0.25 m, on both sides.
    expect(creek.creek?.left).toHaveLength(41);
    expect(creek.creek?.right[0]).toEqual([-5, 0.01]);
    expect(creek.placements[0]?.slot).toBe('bridge-pond');
  });

  it('fails a location that places an asset without an exported GLB', async () => {
    await writeLocation([
      ...PLACEMENTS,
      {
        asset: 'B-137',
        slug: 'old-grenade',
        across: 25,
        up: 0,
        toward: 25,
        rotationY: 0,
        scale: 1,
      },
    ]);
    const result = await run();
    expect(result.exitCode).toBe(1);
    expect(result.report?.errors).toContain(
      'village-pond: placement asset B-137 (old-grenade) has no exported GLB yet.',
    );
  });

  it('writes nothing on a dry run', async () => {
    const result = await run({ dryRun: true });
    expect(result.exitCode).toBe(0);
    expect(lines[1]).toBe('Dry run: 5 GLB files would be written, 1 location layouts.');
    expect(existsSync(path.join(root, 'public'))).toBe(false);
    expect(existsSync(path.join(root, 'asset-report.json'))).toBe(false);
  });

  it('does nothing without sources, unless the source folder was given explicitly', async () => {
    await rm(path.join(root, 'source'), { recursive: true });
    expect((await run()).exitCode).toBe(0);
    expect(lines[0]).toMatch(/Nothing to do/);
    expect((await run({ sourceExplicit: true })).exitCode).toBe(1);
    expect(existsSync(path.join(root, 'available-models.generated.json'))).toBe(false);
  });

  it('stops before any work when KTX2 is required and toktx is missing', async () => {
    const result = await run({ textureMode: 'ktx2' });
    expect(result.exitCode).toBe(1);
    expect(lines[0]).toMatch(/--texture-mode ktx2 needs toktx/);
    expect(existsSync(path.join(root, 'public'))).toBe(false);
  });
});
