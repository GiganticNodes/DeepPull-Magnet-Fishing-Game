import { describe, expect, it } from 'vitest';

import type { SolidGeometry } from '../collision/solid-shapes.ts';
import {
  footingRange,
  intrusions,
  joinTriangles,
  outlineGap,
  placedOutline,
  placedTriangles,
  standHeight,
  surfaceUnder,
  surfacesAt,
} from './footing.ts';

/** A closed box from `min` to `max`, twelve triangles. */
function box(
  min: readonly [number, number, number],
  max: readonly [number, number, number],
): SolidGeometry {
  const [x0, y0, z0] = min;
  const [x1, y1, z1] = max;
  const corners = [
    [x0, y0, z0],
    [x1, y0, z0],
    [x1, y1, z0],
    [x0, y1, z0],
    [x0, y0, z1],
    [x1, y0, z1],
    [x1, y1, z1],
    [x0, y1, z1],
  ];
  const faces = [
    [0, 1, 2, 0, 2, 3],
    [4, 6, 5, 4, 7, 6],
    [0, 4, 5, 0, 5, 1],
    [3, 2, 6, 3, 6, 7],
    [0, 3, 7, 0, 7, 4],
    [1, 5, 6, 1, 6, 2],
  ].flat();
  return { positions: corners.flat(), indices: faces };
}

const IN_PLACE = { x: 0, y: 0, z: 0, yaw: 0, scale: 1 };

/** Two steps up a slab: 0.2 m from z 1 to 2, 0.4 m from z 2 to 3. */
const STEPS = joinTriangles([
  placedTriangles(box([-2, 0, 1], [2, 0.2, 2]), IN_PLACE),
  placedTriangles(box([-2, 0, 2], [2, 0.4, 3]), IN_PLACE),
]);

describe('the surface under a point', () => {
  it('finds every crossing of the vertical line', () => {
    // Where two triangles of a face share an edge, both meet the line: heights count once.
    const heights = [...new Set(surfacesAt(STEPS, 0.3, 1.4).map((y) => y.toFixed(3)))].sort();
    expect(heights).toEqual(['0.000', '0.200']);
  });

  it('takes the highest surface within reach, and the ground elsewhere', () => {
    expect(surfaceUnder(STEPS, 0, 2.5, 0, 0.6)).toBeCloseTo(0.4);
    expect(surfaceUnder(STEPS, 0, 0.5, 0, 0.6)).toBe(0);
    // A canopy overhead is out of reach.
    const canopy = placedTriangles(box([-2, 4, 0], [2, 4.3, 3]), IN_PLACE);
    expect(surfaceUnder(canopy, 0, 1, 0, 0.6)).toBe(0);
  });

  it('shows steps under a footprint as a spread, and stands on the highest', () => {
    const onEdge = { x: 0, z: 2, radius: 0.3 };
    const range = footingRange(STEPS, onEdge, 0, 0.6);
    expect(range.low).toBeCloseTo(0.2);
    expect(range.high).toBeCloseTo(0.4);
    expect(standHeight(STEPS, onEdge, 0, 0.6)).toBeCloseTo(0.4);
    const flat = footingRange(STEPS, { x: 0, z: 2.5, radius: 0.3 }, 0, 0.6);
    expect(flat.high - flat.low).toBeCloseTo(0);
  });
});

describe('placing a model', () => {
  it('turns about +Y and scales from its origin', () => {
    const turned = placedTriangles(box([0, 0, 1], [0.1, 0.1, 1.1]), {
      x: 10,
      y: 1,
      z: 0,
      yaw: Math.PI / 2,
      scale: 2,
    });
    // +Z of the model turned a quarter to +X of the world, doubled.
    let minX = Infinity;
    let minY = Infinity;
    for (let at = 0; at < turned.length; at += 3) {
      minX = Math.min(minX, turned[at] ?? 0);
      minY = Math.min(minY, turned[at + 1] ?? 0);
    }
    expect(minX).toBeCloseTo(12);
    expect(minY).toBeCloseTo(1);
  });
});

describe('bodies against a model', () => {
  const wall = placedTriangles(box([-2, 0, 0], [2, 3, 0.2]), IN_PLACE);

  it('counts the triangles that reach into an upright cylinder', () => {
    expect(intrusions(wall, { x: 0, z: 0.4, radius: 0.3, bottom: 0.05, top: 1.7 })).toBeGreaterThan(
      0,
    );
    expect(intrusions(wall, { x: 0, z: 0.6, radius: 0.3, bottom: 0.05, top: 1.7 })).toBe(0);
    // Above the wall's top a body stands clear.
    expect(intrusions(wall, { x: 0, z: 0.1, radius: 0.3, bottom: 3.1, top: 4 })).toBe(0);
  });

  it('measures the room between two outlines', () => {
    const a = placedOutline(box([-1, 0, -1], [1, 2, 1]), IN_PLACE, 0.05, 1.5);
    const b = placedOutline(box([-1, 0, -1], [1, 2, 1]), { ...IN_PLACE, x: 5 }, 0.05, 1.5);
    expect(outlineGap(a, b)).toBeCloseTo(3);
    const c = placedOutline(box([-1, 0, -1], [1, 2, 1]), { ...IN_PLACE, x: 1.5 }, 0.05, 1.5);
    expect(outlineGap(a, c)).toBe(0);
  });
});
