import { existsSync } from 'node:fs';
import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { DEFAULT_PATHS } from '../src/paths.ts';
import { createIO } from '../src/process-model.ts';
import {
  STANDING_HEIGHTS,
  restBounds,
  standingHeight,
  standingHeightProblem,
} from '../src/standing-height.ts';
import { createModelDocument } from './fixtures.ts';

const PEOPLE = [
  'player',
  'merchant',
  'mechanic',
  'fuel-attendant',
  'curator',
  'street-vendor',
  'angler',
  'kid',
] as const;

describe('standingHeight', () => {
  it('measures a skinned model where its joints put it, not where its positions lie', () => {
    const document = createModelDocument({ slot: 'duck', skinned: true, size: [0.4, 0.38, 0.6] });
    expect(standingHeight(document)).toBeCloseTo(0.38, 6);
    // Raising the skeleton raises the drawn body; the node of the skinned mesh does not count.
    const hip = document
      .getRoot()
      .listNodes()
      .find((node) => node.getName() === 'hip');
    hip?.setTranslation([0, 0.5, 0]);
    document
      .getRoot()
      .listNodes()
      .find((node) => node.getName() === 'duck_LOD0')
      ?.setTranslation([0, 7, 0]);
    expect(restBounds(document)?.min[1]).toBeCloseTo(0.5, 6);
    expect(standingHeight(document)).toBeCloseTo(0.38, 6);
  });

  it('measures the first level of detail of an unskinned model in the world', () => {
    const document = createModelDocument({ slot: 'bench', lods: 2, size: [1.5, 0.9, 0.6] });
    // A coarser level that sits elsewhere does not change the measure.
    document
      .getRoot()
      .listNodes()
      .find((node) => node.getName() === 'bench_LOD1')
      ?.setTranslation([0, 3, 0]);
    expect(standingHeight(document)).toBeCloseTo(0.9, 6);
  });
});

describe('standingHeightProblem', () => {
  it('accepts a model inside its range and any slot without one', () => {
    expect(standingHeightProblem('kid', 1.42)).toBeUndefined();
    expect(standingHeightProblem('player', 1.75)).toBeUndefined();
    expect(standingHeightProblem('bench', 5)).toBeUndefined();
    expect(standingHeightProblem(null, 5)).toBeUndefined();
  });

  it('names the size of a model outside its range', () => {
    expect(standingHeightProblem('kid', 1.35)).toBe(
      'kid stands 1.350 m tall in its rest pose; a real one stands 1.40 to 1.45 m.',
    );
    expect(standingHeightProblem('dog', 1.2)).toMatch(/dog stands 1.200 m/);
    expect(standingHeightProblem('kid', undefined)).toMatch(/no geometry/);
  });

  it('holds the cat to a domestic cat, not the 0.52 m one it was', () => {
    expect(standingHeightProblem('cat', 0.52)).toBe(
      'cat stands 0.520 m tall in its rest pose; a real one stands 0.30 to 0.38 m.',
    );
    expect(standingHeightProblem('cat', 0.37)).toBeUndefined();
  });

  it('has a range for every person, from a child to a tall adult', () => {
    for (const slot of PEOPLE) {
      const range = STANDING_HEIGHTS[slot];
      expect(range, slot).toBeDefined();
      const [low = 0, high = 0] = range ?? [];
      expect(low, slot).toBeGreaterThanOrEqual(1.4);
      expect(high, slot).toBeLessThanOrEqual(1.85);
      expect(low, slot).toBeLessThan(high);
    }
    // The kid stays clearly shorter than every adult.
    const kid = STANDING_HEIGHTS.kid?.[1] ?? Infinity;
    for (const slot of PEOPLE.filter((person) => person !== 'kid')) {
      expect(STANDING_HEIGHTS[slot]?.[0], slot).toBeGreaterThan(kid);
    }
  });
});

/** The shipped models of the slots with a range, found by file name under the output folder. */
async function shippedModels(directory: string): Promise<Map<string, string>> {
  const found = new Map<string, string>();
  const walk = async (folder: string) => {
    for (const entry of await readdir(folder, { withFileTypes: true })) {
      const file = path.join(folder, entry.name);
      if (entry.isDirectory()) await walk(file);
      else if (entry.name.endsWith('.glb')) {
        const slot = entry.name.slice(0, -'.glb'.length);
        if (STANDING_HEIGHTS[slot] !== undefined) found.set(slot, file);
      }
    }
  };
  await walk(directory);
  return found;
}

const MODELS = path.join(DEFAULT_PATHS.out, 'models');

// The shipped models are pipeline output (not in the repository): measured where they exist.
describe.skipIf(!existsSync(MODELS))('the shipped people and animals', () => {
  it('stand at the height of a real one of their kind', async () => {
    const io = await createIO();
    const models = await shippedModels(MODELS);
    expect(models.size).toBeGreaterThan(0);
    for (const [slot, file] of models) {
      const height = standingHeight(await io.readBinary(new Uint8Array(await readFile(file))));
      expect(standingHeightProblem(slot, height), slot).toBeUndefined();
    }
  }, 120_000);
});
