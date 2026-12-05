import { describe, expect, it } from 'vitest';

import { channelCorridors, channelDistance, placeOf } from '../world-layout.ts';
import { BIOMES, emptyWeights } from './biomes.ts';
import { groundHeight } from './ground.ts';
import { SCATTER_STRIDE, scatterChunk } from './scatter.ts';
import { PALM_RIVER_METERS, TREE_SHARES, palmAllowed, treeKindAt } from './tree-mix.ts';

const URBAN = (() => {
  const weights = emptyWeights();
  weights.fill(0);
  weights[BIOMES.indexOf('urban')] = 1;
  return weights;
})();
const MEADOW = (() => {
  const weights = emptyWeights();
  weights.fill(0);
  weights[BIOMES.indexOf('meadow')] = 1;
  return weights;
})();

describe('tree mix', () => {
  it('grows no palms in the temperate biomes', () => {
    expect(TREE_SHARES.country[2]).toBe(0);
    expect(TREE_SHARES.meadow[2]).toBe(0);
    expect(TREE_SHARES.woods[2]).toBe(0);
    expect(TREE_SHARES.rock[2]).toBe(0);
    for (const shares of Object.values(TREE_SHARES)) {
      expect(shares[0] + shares[1] + shares[2]).toBeCloseTo(1, 9);
    }
  });

  it('keeps palms to the urban bank of the City River', () => {
    const river = placeOf(3);
    expect(palmAllowed(river.x, river.z, URBAN)).toBe(true);
    expect(palmAllowed(river.x, river.z, MEADOW)).toBe(false);
    expect(treeKindAt('palm', river.x, river.z, MEADOW)).toBe('broadleaf');
    expect(treeKindAt('palm', 0, 0, URBAN)).toBe('broadleaf');
    expect(treeKindAt('conifer', 0, 0, URBAN)).toBe('conifer');
  });

  it('scatters no palm far from the river anywhere in the region', () => {
    const river = channelCorridors().find((corridor) => corridor.id === 'river');
    expect(river).toBeDefined();
    if (river === undefined) return;
    let palms = 0;
    for (let column = -12; column <= 12; column += 3) {
      for (let row = -12; row <= 12; row += 3) {
        const values = scatterChunk(column, row, groundHeight).palm;
        for (let at = 0; at < values.length; at += SCATTER_STRIDE) {
          palms += 1;
          expect(channelDistance(river, values[at] ?? 0, values[at + 2] ?? 0)).toBeLessThanOrEqual(
            PALM_RIVER_METERS,
          );
        }
      }
    }
    expect(palms).toBeGreaterThanOrEqual(0);
  });
});
