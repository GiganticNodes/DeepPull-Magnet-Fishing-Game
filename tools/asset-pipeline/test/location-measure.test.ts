import type { Document } from '@gltf-transform/core';
import { describe, expect, it } from 'vitest';

import {
  MeasureError,
  OPEN_SKY_METERS,
  acrossOnCircle,
  crossSectionAt,
  deckTopAt,
  finestTriangles,
  placeTriangles,
  roadProfile,
  spanClearance,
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

/** Two triangles of a vertical wall at `x`, from `y0` to `y1` up and `z0` to `z1` along. */
function wall(x: number, y0: number, y1: number, z0: number, z1: number): Triangle[] {
  const a: Vec3 = [x, y0, z0];
  const b: Vec3 = [x, y0, z1];
  const c: Vec3 = [x, y1, z1];
  const d: Vec3 = [x, y1, z0];
  return [
    [a, b, c],
    [a, c, d],
  ];
}

/** A placement 5 m up, unturned (the layout turns by rotationY + PI). */
const PLACE_HIGH = { across: 0, up: 5, toward: 0, rotationY: -Math.PI, scale: 1 };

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

  it('take the deck top from the surfaces that face up, also under a mirroring node', () => {
    // A 3.5 x 1.39 x 12 m slab standing on y = 0 with no ramp onto it: the road profile runs at
    // its underside (0), yet the deck is its top.
    const slab = createModelDocument({ slot: 'slab', lods: 1, size: [3.5, 1.39, 12] });
    const rounded = (heights: number[]) =>
      heights.map((height) => Math.round(height * 1000) / 1000);
    expect(rounded(surfacesAt(finestTriangles(slab), 0, 1))).toEqual([0, 1.39]);
    expect(rounded(surfacesAt(finestTriangles(slab), 0, 1, 'up'))).toEqual([1.39]);
    expect(deckTopAt(finestTriangles(slab), 1, 0)).toBeCloseTo(1.39, 6);
    expect(deckTopAt(finestTriangles(slab), 1, 1.39)).toBeCloseTo(1.39, 6);
    // Mirrored by its node (glTF reverses the winding there), the top still faces up.
    for (const node of slab.getRoot().listNodes()) {
      if (node.getMesh() !== null) node.setScale([-1, 1, 1]);
    }
    expect(rounded(surfacesAt(finestTriangles(slab), 0, 1, 'up'))).toEqual([1.39]);
    // Of two decks facing up, the one nearest the road.
    const upper = createModelDocument({ slot: 'upper', lods: 1, size: [3.5, 0.2, 12] });
    const both = [...finestTriangles(slab), ...placeTriangles(finestTriangles(upper), PLACE_HIGH)];
    expect(deckTopAt(both, 1, 1.3)).toBeCloseTo(1.39, 6);
    expect(deckTopAt(both, 1, 6)).toBeCloseTo(5.2, 6);
    // Off the decks along the road: no deck at all.
    expect(() => deckTopAt(both, 30, 1.39)).toThrow(MeasureError);
  });

  it('measure the roadway through a truss bridge: deck, clear width, clear height', () => {
    // A 5 m deck at 1.4 over 10 m, trusses at +-2.6 with guardrails at +-2.42 from 0.15 m over
    // the deck, a portal girder from 5.7 up, and a sloped knee plate lower than the girder but
    // outside the guardrails.
    const truss: Triangle[] = [
      ...flat(-2.5, 2.5, -5, 5, 1.4),
      ...wall(-2.6, 0.9, 6.3, -4.9, 4.9),
      ...wall(2.6, 0.9, 6.3, -4.9, 4.9),
      ...wall(-2.42, 1.55, 2.1, -4.8, 4.8),
      ...wall(2.42, 1.55, 2.1, -4.8, 4.8),
      ...flat(-2.6, 2.6, -4.9, -4.7, 5.7),
      ...flat(-2.6, 2.6, 4.7, 4.9, 5.7),
      ...ramp(2.45, 2.6, -4.8, 5.2, -4.8, 5.9),
    ];
    expect(spanClearance(truss, 1.4)).toEqual({
      deckTop: 1.4,
      width: 4.84,
      height: 4.3,
      from: -5,
      to: 5,
    });
    // A sign post standing on the deck narrows the roadway to the post.
    const post = wall(1.5, 1.4, 3, -4.5, -4.4);
    expect(spanClearance([...truss, ...post], 1.4).width).toBeCloseTo(2.42 + 1.5, 9);
    // A slab with nothing over it: as wide as the deck, open to the sky.
    expect(spanClearance(flat(-1.75, 1.75, -6, 6, 1.39), 1.39)).toEqual({
      deckTop: 1.39,
      width: 3.5,
      height: OPEN_SKY_METERS,
      from: -6,
      to: 6,
    });
    expect(() => spanClearance(truss, 2)).toThrow(MeasureError);
  });
});
