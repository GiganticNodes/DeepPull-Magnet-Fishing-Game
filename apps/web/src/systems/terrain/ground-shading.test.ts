import { describe, expect, it } from 'vitest';

import { BIOMES } from './biomes.ts';
import { groundHeight } from './ground.ts';
import {
  HIGH_GROUND,
  LAYER_GLSL,
  ROCK_SLOPE,
  SOIL_SLOPE,
  layerWeights,
  shadeGrid,
} from './ground-shading.ts';

describe('ground layers', () => {
  it('always sum to one', () => {
    for (const slope of [0, 0.05, 0.15, 0.3, 0.45, 0.7]) {
      for (const height of [-2, 0, 20, 50, 80]) {
        for (const soil of [0, 0.4, 1]) {
          const { grass, soil: dirt, rock } = layerWeights(slope, height, soil);
          expect(grass + dirt + rock).toBeCloseTo(1, 6);
          for (const value of [grass, dirt, rock]) {
            expect(value).toBeGreaterThanOrEqual(0);
            expect(value).toBeLessThanOrEqual(1);
          }
        }
      }
    }
  });

  it('keeps flat lowland grass, turns slopes to soil and cliffs to rock', () => {
    expect(layerWeights(0.02, 5, 0)).toEqual({ grass: 1, soil: 0, rock: 0 });
    const slope = layerWeights(SOIL_SLOPE[1], 5, 0);
    expect(slope.soil).toBeCloseTo(1, 6);
    expect(slope.rock).toBe(0);
    expect(layerWeights(ROCK_SLOPE[1], 5, 0).rock).toBeCloseTo(1, 6);
  });

  it('bares the banks by the soil hint', () => {
    expect(layerWeights(0, 0, 1).soil).toBeCloseTo(1, 6);
    expect(layerWeights(0, 0, 0.5).soil).toBeCloseTo(0.5, 6);
  });

  it('shows rock on gentle slopes of the high ground only', () => {
    expect(layerWeights(0.2, 10, 0).rock).toBe(0);
    expect(layerWeights(0.2, HIGH_GROUND[1], 0).rock).toBeGreaterThan(0.5);
  });

  it('writes the same thresholds into the shader', () => {
    for (const value of [...SOIL_SLOPE, ...ROCK_SLOPE]) {
      expect(LAYER_GLSL).toContain(value.toFixed(3));
    }
    expect(LAYER_GLSL).toContain('vec3 groundLayers(float slope, float height, float soilHint)');
  });
});

describe('grid shading', () => {
  const side = 9;
  const spacing = 4;
  const gridOf = (originX: number, originZ: number) => {
    const heights = new Float32Array(side * side);
    const weights = new Float32Array(side * side * BIOMES.length);
    const dryness = new Float32Array(side * side);
    for (let i = 0; i < side; i += 1) {
      for (let j = 0; j < side; j += 1) {
        heights[j + i * side] = groundHeight(originX + i * spacing, originZ + j * spacing);
        weights[(j + i * side) * BIOMES.length] = 1;
      }
    }
    return shadeGrid(originX, originZ, side, spacing, heights, weights, dryness, false);
  };

  it('gives flat ground a straight up normal', () => {
    const flat = shadeGrid(
      0,
      0,
      3,
      4,
      new Float32Array(9).fill(groundHeight(0, 0)),
      Float32Array.from({ length: 9 * BIOMES.length }, (_, index) =>
        index % BIOMES.length === 0 ? 1 : 0,
      ),
      new Float32Array(9),
      false,
    );
    // The middle sample has its four neighbors inside the grid.
    expect([...flat.normals.subarray(12, 15)]).toEqual([0, 127, 0]);
  });

  it('agrees with the neighboring grid on the shared edge, so no seam shows in the light', () => {
    const left = gridOf(600, -400);
    const right = gridOf(600 + (side - 1) * spacing, -400);
    for (let j = 0; j < side; j += 1) {
      const a = (j + (side - 1) * side) * 3;
      const b = j * 3;
      expect([...left.normals.subarray(a, a + 3)]).toEqual([...right.normals.subarray(b, b + 3)]);
      expect([
        ...left.tints.subarray(j * 4 + (side - 1) * side * 4, j * 4 + (side - 1) * side * 4 + 4),
      ]).toEqual([...right.tints.subarray(j * 4, j * 4 + 4)]);
    }
  });

  it('writes unit normals and full tints', () => {
    const grid = gridOf(-300, 900);
    for (let at = 0; at < grid.normals.length; at += 3) {
      const length = Math.hypot(
        grid.normals[at] ?? 0,
        grid.normals[at + 1] ?? 0,
        grid.normals[at + 2] ?? 0,
      );
      expect(length).toBeGreaterThan(124);
      expect(length).toBeLessThan(130);
      expect(grid.normals[at + 1] ?? 0).toBeGreaterThan(0);
    }
    expect(grid.tints.length).toBe(side * side * 4);
  });
});
