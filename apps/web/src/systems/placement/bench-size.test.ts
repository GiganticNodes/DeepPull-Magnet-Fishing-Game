import { readFileSync } from 'node:fs';
import path from 'node:path';

import { beforeAll, describe, expect, it } from 'vitest';

import { glbGeometry } from '../../assets/glb-geometry.ts';
import { modelSlotOf } from '../../assets/manifest.ts';
import type { SolidGeometry } from '../collision/solid-shapes.ts';
import { DRESSING_BOXES } from './dressing-models.ts';
import { LOT_MODEL_BOXES } from './roadside-lots.ts';

const PUBLIC = path.resolve(import.meta.dirname, '..', '..', '..', 'public');

/** The corners of triangle `t` of a geometry. */
function corners(geometry: SolidGeometry, t: number): [number, number, number][] {
  const { positions, indices } = geometry;
  return [0, 1, 2].map((k) => {
    const v = indices === undefined ? t * 3 + k : (indices[t * 3 + k] ?? 0);
    return [positions[v * 3] ?? 0, positions[v * 3 + 1] ?? 0, positions[v * 3 + 2] ?? 0];
  });
}

/**
 * The highest point where the plane x = 0 (the middle of the bench, between its end castings)
 * cuts a surface in front of `minZ`: the top of the seat slats there.
 */
function middleTop(geometry: SolidGeometry, minZ: number): number {
  const count = (geometry.indices?.length ?? geometry.positions.length / 3) / 3;
  let top = -Infinity;
  for (let t = 0; t < count; t += 1) {
    const points = corners(geometry, t);
    for (let k = 0; k < 3; k += 1) {
      const a = points[k];
      const b = points[(k + 1) % 3];
      if (a === undefined || b === undefined || a[0] === b[0]) continue;
      const share = -a[0] / (b[0] - a[0]);
      if (share < 0 || share > 1) continue;
      const y = a[1] + (b[1] - a[1]) * share;
      const z = a[2] + (b[2] - a[2]) * share;
      if (z > minZ) top = Math.max(top, y);
    }
  }
  return top;
}

const bench = modelSlotOf('bench');

describe.skipIf(!bench.available)('the park bench at a real size', () => {
  let geometry: SolidGeometry = { positions: [] };
  const box = { minX: 0, maxX: 0, maxY: 0, minZ: 0, maxZ: 0 };

  beforeAll(async () => {
    geometry = await glbGeometry(readFileSync(path.join(PUBLIC, bench.path)));
    const { positions } = geometry;
    const axis = (offset: number) => {
      const values = Array.from(
        { length: positions.length / 3 },
        (_, i) => positions[i * 3 + offset] ?? 0,
      );
      return [Math.min(...values), Math.max(...values)] as const;
    };
    [box.minX, box.maxX] = axis(0);
    box.maxY = axis(1)[1];
    [box.minZ, box.maxZ] = axis(2);
  });

  it('sits, leans, and stands as a real park bench does', () => {
    // Real park benches: seat 0.43 to 0.46 m, back 0.80 to 0.90 m, 0.60 to 0.70 m deep, and
    // 1.5 to 1.8 m long. The front of the model faces +Z; the seat is the front half.
    const seat = middleTop(geometry, (box.minZ + box.maxZ) / 2);
    expect(seat).toBeGreaterThanOrEqual(0.42);
    expect(seat).toBeLessThanOrEqual(0.46);
    expect(box.maxY).toBeGreaterThanOrEqual(0.8);
    expect(box.maxY).toBeLessThanOrEqual(0.9);
    expect(box.maxZ - box.minZ).toBeGreaterThanOrEqual(0.6);
    expect(box.maxZ - box.minZ).toBeLessThanOrEqual(0.7);
    expect(box.maxX - box.minX).toBeGreaterThanOrEqual(1.5);
    expect(box.maxX - box.minX).toBeLessThanOrEqual(1.8);
  });

  it('places it by the box the file measures, in the dressing and on the lots', () => {
    for (const placed of [DRESSING_BOXES.bench, LOT_MODEL_BOXES.bench]) {
      expect(placed.minX).toBeCloseTo(box.minX, 2);
      expect(placed.maxX).toBeCloseTo(box.maxX, 2);
      expect(placed.minZ).toBeCloseTo(box.minZ, 2);
      expect(placed.maxZ).toBeCloseTo(box.maxZ, 2);
      expect(placed.height).toBeCloseTo(box.maxY, 2);
    }
  });
});
