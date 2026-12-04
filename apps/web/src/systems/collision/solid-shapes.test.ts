import { describe, expect, it } from 'vitest';

import {
  bandOutline,
  convexHull2,
  groundBounds,
  heightRange,
  prismPoints,
  slicedHullPoints,
  trunkCircle,
} from './solid-shapes.ts';
import { boxGeometry, cylinderGeometry, joinGeometry } from './test-geometry.ts';

describe('bandOutline', () => {
  it('finds a wall that has no vertex inside the band', () => {
    // A 4 m tall box: its corners lie at 0 and 4 m only.
    const outline = bandOutline(boxGeometry([-2, 0, -1], [2, 4, 1]), 0.5, 1.5);
    expect(groundBounds(outline)).toEqual({ minX: -2, maxX: 2, minZ: -1, maxZ: 1 });
  });

  it('leaves out what stands entirely above or below the band', () => {
    const canopy = boxGeometry([-5, 3, -5], [5, 6, 5]);
    const trunk = cylinderGeometry(0, 0, 0.4, 0, 3);
    const outline = bandOutline(joinGeometry(canopy, trunk), 0.7, 1.5);
    const bounds = groundBounds(outline);
    expect(bounds?.maxX).toBeCloseTo(0.4, 5);
    expect(bounds?.minZ).toBeGreaterThan(-0.41);
  });

  it('gives nothing for a model outside the band', () => {
    expect(bandOutline(boxGeometry([0, 3, 0], [1, 4, 1]), 0, 2)).toEqual([]);
  });
});

describe('convexHull2', () => {
  it('keeps the corners of a square and drops the inside and collinear points', () => {
    const hull = convexHull2([0, 0, 2, 0, 2, 2, 0, 2, 1, 1, 1, 0, 0, 0]);
    expect(hull).toHaveLength(4);
    expect(new Set(hull.map((point) => `${point.x},${point.z}`))).toEqual(
      new Set(['0,0', '2,0', '2,2', '0,2']),
    );
  });

  it('returns fewer than three points unchanged', () => {
    expect(convexHull2([1, 2])).toEqual([{ x: 1, z: 2 }]);
  });
});

describe('trunkCircle', () => {
  it('measures a trunk cut at the band and leaves out a branch above it', () => {
    const trunk = cylinderGeometry(0.2, -0.1, 0.35, 0, 3);
    // A thin branch that leaves the trunk just above the band.
    const branch = boxGeometry([0.3, 1.6, -0.05], [2.5, 1.8, 0.05]);
    const circle = trunkCircle(bandOutline(joinGeometry(trunk, branch), 0.7, 1.5), 0.5);
    expect(circle?.x).toBeCloseTo(0.2, 1);
    expect(circle?.z).toBeCloseTo(-0.1, 1);
    expect(circle?.radius).toBeGreaterThan(0.3);
    expect(circle?.radius).toBeLessThan(0.4);
  });

  it('gives nothing without points', () => {
    expect(trunkCircle([], 0.5)).toBeUndefined();
  });
});

describe('heightRange, slicedHullPoints, and prismPoints', () => {
  it('measures the height of a model', () => {
    const range = heightRange(boxGeometry([0, -0.2, 0], [1, 1.3, 1]));
    expect(range.bottom).toBeCloseTo(-0.2, 5);
    expect(range.top).toBeCloseTo(1.3, 5);
  });

  it('keeps a rounded body within its bounds with few points', () => {
    const geometry = cylinderGeometry(0, 0, 1, 0, 1.2, 48);
    const points = slicedHullPoints(geometry, 4);
    // At most 16 corners per band, at the middle of each band plus the base and the top.
    expect(points.length / 3).toBeLessThanOrEqual(16 * 6);
    for (let at = 0; at < points.length; at += 3) {
      expect(Math.hypot(points[at] ?? 0, points[at + 2] ?? 0)).toBeLessThanOrEqual(1 + 1e-5);
      expect(points[at + 1]).toBeGreaterThanOrEqual(0);
      expect(points[at + 1]).toBeLessThanOrEqual(1.2 + 1e-5);
    }
  });

  it('stands an outline from the base to the top', () => {
    const points = prismPoints(
      [
        { x: 0, z: 0 },
        { x: 1, z: 0 },
        { x: 0, z: 1 },
      ],
      0,
      3,
    );
    expect(Array.from(points)).toEqual([0, 0, 0, 0, 3, 0, 1, 0, 0, 1, 3, 0, 0, 0, 1, 0, 3, 1]);
  });
});
