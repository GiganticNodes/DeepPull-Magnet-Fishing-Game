import type { Document } from '@gltf-transform/core';
import { describe, expect, it } from 'vitest';

import {
  MeasureError,
  acrossOnCircle,
  crossSectionAt,
  finestTriangles,
  placeTriangles,
  roadProfile,
  surfacesAt,
  type Triangle,
  type Vec3,
} from '../src/location-measure.ts';
import { createModelDocument } from './fixtures.ts';

/** Two triangles covering a horizontal rectangle at height `y`. */
function flat(minX: number, maxX: number, minZ: number, maxZ: number, y: number): Triangle[] {
  const a: Vec3 = [minX, y, minZ];
  const b: Vec3 = [maxX, y, minZ];
  const c: Vec3 = [maxX, y, maxZ];
  const d: Vec3 = [minX, y, maxZ];
  return [
    [a, b, c],
    [a, c, d],
  ];
}

/** A ramp along z from (z0, y0) to (z1, y1), as wide as x runs. */
function ramp(minX: number, maxX: number, z0: number, y0: number, z1: number, y1: number) {
  const a: Vec3 = [minX, y0, z0];
  const b: Vec3 = [maxX, y0, z0];
  const c: Vec3 = [maxX, y1, z1];
  const d: Vec3 = [minX, y1, z1];
  return [
    [a, b, c],
    [a, c, d],
  ] as Triangle[];
}

describe('location measurements', () => {
  it('read the finest level of a model with its node transforms', () => {
    const document: Document = createModelDocument({
      slot: 'ground',
      lods: 3,
      size: [10, 2, 10],
      translation: [1, 0, 0],
    });
    const triangles = finestTriangles(document);
    // One box of the finest level: 12 triangles, moved by its node.
    expect(triangles).toHaveLength(12);
    const xs = triangles.flatMap((triangle) => triangle.map(([x]) => x));
    expect(Math.min(...xs)).toBeCloseTo(-4, 9);
    expect(Math.max(...xs)).toBeCloseTo(6, 9);
    expect(surfacesAt(triangles, 0, 0)).toEqual([0, 2]);
  });

  it('place a model by the layout convention: at (-across, up, toward), turned by rotationY + PI', () => {
    const arrow: Triangle[] = [
      [
        [0, 0, 0],
        [0, 0, 1],
        [1, 0, 0],
      ],
    ];
    const [placed] = placeTriangles(arrow, {
      across: 2,
      up: 0.5,
      toward: 3,
      rotationY: 0,
      scale: 2,
    });
    // The origin lands at (-2, 0.5, 3); the model's front (+Z) turns to -Z, the landing.
    expect(placed?.[0][0]).toBeCloseTo(-2, 9);
    expect(placed?.[0][1]).toBeCloseTo(0.5, 9);
    expect(placed?.[0][2]).toBeCloseTo(3, 9);
    expect(placed?.[1][2]).toBeCloseTo(3 - 2, 9);
    expect(placed?.[2][0]).toBeCloseTo(-2 - 2, 9);
  });

  it('follow the road up a ramp onto a deck, never onto the beams over it or the bed under it', () => {
    const surface = [
      ...ramp(-3, 3, -20, 0, -7, 1.39),
      ...ramp(-3, 3, 7, 1.39, 20, 0),
      // The deck, a beam across the road 2.4 m above it, and the creek bed below.
      ...flat(-2, 2, -7, 7, 1.39),
      ...flat(-2, 2, -0.5, 0.5, 3.8),
      ...flat(-10, 10, -6, 6, -1.3),
    ];
    const profile = roadProfile(surface, { half: 20, step: 0.5, start: 0 });
    expect(profile).toHaveLength(81);
    expect(profile[0]).toEqual([-20, 0]);
    expect(profile.at(-1)).toEqual([20, 0]);
    const at = (toward: number) => profile.find(([value]) => value === toward)?.[1];
    expect(at(0)).toBe(1.39);
    expect(at(-13.5)).toBeCloseTo(0.695, 3);
    expect(Math.max(...profile.map(([, up]) => up))).toBe(1.39);
    expect(() => roadProfile(flat(5, 6, -1, 1, 0), { half: 1, step: 0.5, start: 0 })).toThrow(
      MeasureError,
    );
  });

  it('take the topmost ground across a line', () => {
    // A trench 1 m deep between toward -1 and 1, at across 70 (x = -70).
    const ground = [
      ...flat(-75, -65, -3, -1, 0),
      ...flat(-75, -65, -1, 1, -1),
      ...flat(-75, -65, 1, 3, 0),
    ];
    const section = crossSectionAt(ground, { across: 70, from: -3, to: 3, step: 1 });
    expect(section).toEqual([
      [-3, 0],
      [-2, 0],
      [-1, 0],
      [0, -1],
      [1, 0],
      [2, 0],
      [3, 0],
    ]);
    expect(() => crossSectionAt(ground, { across: -70, from: -3, to: 3, step: 1 })).toThrow(
      /across -70/,
    );
  });

  it('measure a channel where it crosses the area edge', () => {
    const onRim = acrossOnCircle(75, 0.01, 1);
    expect(onRim(0)).toBeCloseTo(74.99, 9);
    expect(onRim(3)).toBeCloseTo(Math.sqrt(75 ** 2 - 9) - 0.01, 9);
    expect(acrossOnCircle(75, 0.01, -1)(0)).toBeCloseTo(-74.99, 9);
    // A bed that deepens toward the rim: the samples follow the circle, not a straight line.
    const bowl: Triangle[] = [
      [
        [-70, 0, -10],
        [-80, -1, -10],
        [-80, -1, 10],
      ],
      [
        [-70, 0, -10],
        [-80, -1, 10],
        [-70, 0, 10],
      ],
    ];
    const section = crossSectionAt(bowl, { across: onRim, from: -4, to: 4, step: 4 });
    expect(section.map(([toward]) => toward)).toEqual([-4, 0, 4]);
    expect(section[1]?.[1]).toBeCloseTo(-0.499, 3);
    expect(section[0]?.[1]).toBeCloseTo(-(Math.sqrt(75 ** 2 - 16) - 0.01 - 70) / 10, 3);
  });
});
