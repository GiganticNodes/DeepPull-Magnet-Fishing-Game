import { describe, expect, it } from 'vitest';

import { mergeParts, type Part } from '../../scenes/town/kit.ts';
import {
  GROUND_LAYER_GAP,
  PAVING_TOP,
  ROAD_SURFACE_BOTTOM,
  WAY_TOP,
  groundSurface,
  layerGap,
  surfaceHeight,
} from './ground-layers.ts';
import { ROAD_LIFT, profileOf } from './road-mesh.ts';

/** A flat slab from the ground up to `top`, `width` by `length`, its middle at `(x, z)`. */
function slab(x: number, z: number, width: number, length: number, top: number, turn = 0): Part {
  return { shape: 'box', size: [width, top, length], at: [x, 0, z], turn, color: '#888888' };
}

function surfaceOf(part: Part) {
  return groundSurface(mergeParts([part]).positions);
}

describe('ground layer heights', () => {
  it('stack the ways, the paving, and the road at least one gap apart', () => {
    expect(WAY_TOP).toBeGreaterThanOrEqual(GROUND_LAYER_GAP - 1e-9);
    expect(PAVING_TOP - WAY_TOP).toBeGreaterThanOrEqual(GROUND_LAYER_GAP - 1e-9);
    expect(ROAD_SURFACE_BOTTOM - PAVING_TOP).toBeGreaterThanOrEqual(GROUND_LAYER_GAP - 1e-9);
  });

  it('take the road bottom from the lowest edge of every drawn cross section', () => {
    for (const surface of ['asphalt', 'track', 'deck'] as const) {
      for (const height of profileOf(surface, 6.5).heights) {
        expect(ROAD_LIFT + height).toBeGreaterThanOrEqual(ROAD_SURFACE_BOTTOM - 1e-9);
      }
    }
  });
});

describe('layerGap', () => {
  it('reads the top of a slab, not its sides or bottom', () => {
    const top = surfaceOf(slab(0, 0, 2, 4, 0.01));
    expect(surfaceHeight(top, 0.3, -1.2)).toBeCloseTo(0.01, 6);
    expect(surfaceHeight(top, 1.2, 0)).toBeUndefined();
  });

  it('finds two coplanar slabs that overlap, as the old path did on the square', () => {
    const square = surfaceOf({
      shape: 'cylinder',
      size: [40, 0.02, 40],
      at: [0, 0, 0],
      sides: 24,
      color: '#cdb98a',
    });
    const path = surfaceOf(
      slab(19 * Math.SQRT1_2 + 2, -19 * Math.SQRT1_2 - 2, 2.6, 5.7, 0.02, 2.36),
    );
    const gap = layerGap(path, square, 0.05);
    expect(gap.overlap).toBeGreaterThan(0);
    expect(Math.abs(gap.gap)).toBeLessThan(1e-6);
  });

  it('finds a layer that crosses another at a grazing angle', () => {
    const flat = surfaceOf(slab(0, 0, 4, 4, 0.02));
    // A ribbon falling from 0.04 to 0.015 across the slab, as a road shoulder.
    const ribbon = groundSurface(
      new Float32Array([
        -1, 0.04, -2, -1, 0.04, 2, 1, 0.015, -2, 1, 0.015, -2, -1, 0.04, 2, 1, 0.015, 2,
      ]),
    );
    expect(layerGap(flat, ribbon, 0.05).gap).toBeLessThan(0);
  });

  it('keeps layers that only meet along an edge apart', () => {
    const left = surfaceOf(slab(-1, 0, 2, 2, 0.01));
    const right = surfaceOf(slab(1, 0, 2, 2, 0.01));
    expect(layerGap(left, right, 0.05).overlap).toBe(0);
  });

  it('measures the gap between stacked layers', () => {
    const lower = surfaceOf(slab(0, 0, 3, 3, WAY_TOP));
    const upper = surfaceOf(slab(0.5, 0.5, 3, 3, PAVING_TOP));
    const gap = layerGap(lower, upper, 0.05);
    expect(gap.overlap).toBeGreaterThan(0);
    expect(gap.gap).toBeCloseTo(PAVING_TOP - WAY_TOP, 6);
  });
});
