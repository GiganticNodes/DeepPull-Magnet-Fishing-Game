import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

/**
 * Every water surface of the game draws with the one water of `scenes/water` (bug 35): the
 * lakes and the pond of the locations, the world's channels, and the placeholder lakes (the cast
 * magnet rings the world's water, `WorldWater.tsx`). This test reads the sources, so a new water drawn with a material of its own
 * fails here until it goes through `createWaterSurface`.
 */

const SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const WATER_DIR = 'scenes/water/';

/** The files that draw a water surface, each through the shared module. */
const WATER_SITES = [
  'scenes/lake/location-build.ts',
  'scenes/world/Channels.tsx',
  'scenes/lake/LakeArea.tsx',
];

/** The file that runs the water: the world's canvas. */
const RIGS: Readonly<Record<string, string>> = {
  'scenes/sky/SkyRig.tsx': '<WorldWater',
};

/** Builders of water meshes: whoever calls one must hand the mesh to the shared water. */
const WATER_MESHES = /\b(?:buildChannelWater|waterArrays|placeholderWaterArrays)\(/;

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

describe('one water for every water surface', () => {
  it('finds the sources', () => {
    for (const site of WATER_SITES) expect(files.some((file) => file.name === site)).toBe(true);
  });

  it('builds every known water surface through the shared module', () => {
    const missing = WATER_SITES.filter(
      (site) => !files.find((file) => file.name === site)?.text.includes('createWaterSurface('),
    );
    expect(missing).toEqual([]);
  });

  it('hands every water mesh to the shared water', () => {
    const skipping = files
      .filter((file) => !file.name.startsWith(WATER_DIR))
      .filter((file) => WATER_MESHES.test(file.text.replace(/export function \w+\(/g, '')))
      .filter((file) => !file.text.includes('createWaterSurface('))
      .map((file) => file.name);
    expect(skipping).toEqual([]);
  });

  it('names no water material outside the shared module', () => {
    // A material named for water (`material.name = 'x-water'`, a shared material 'x-water').
    const named = /(?:\.name\s*=\s*|SharedMaterial\(\s*)['`"][^'`"]*water[^'`"]*['`"]/i;
    const rogue = files
      .filter((file) => !file.name.startsWith(WATER_DIR))
      .filter((file) => named.test(file.text))
      .map((file) => file.name);
    expect(rogue).toEqual([]);
  });

  it('paints no water with a flat world color', () => {
    const flat = files
      .filter((file) => file.text.includes('WORLD_COLORS.water'))
      .map((file) => file.name);
    expect(flat).toEqual([]);
  });

  it('runs the water in the world', () => {
    for (const [name, marker] of Object.entries(RIGS)) {
      expect(files.find((file) => file.name === name)?.text, name).toContain(marker);
    }
  });
});
