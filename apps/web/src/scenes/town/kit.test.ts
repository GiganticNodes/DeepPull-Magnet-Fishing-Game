import { NullGraphicsDevice } from 'playcanvas';
import { describe, expect, it } from 'vitest';

import { srgbToLinear } from '../../engine/math/color.ts';
import { meshFromArrays } from '../../engine/scene/mesh-data.ts';
import {
  cylinderTriangles,
  icosahedronTriangles,
  mergeParts,
  triangleCount,
  type Part,
} from './kit.ts';

const part = (shape: Part['shape'], extra: Partial<Part> = {}): Part => ({
  shape,
  size: [1, 1, 1],
  at: [0, 0, 0],
  color: '#ff8000',
  ...extra,
});

/** The bounds of merged positions. */
function bounds(positions: Float32Array) {
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (let at = 0; at < positions.length; at += 3) {
    for (let axis = 0; axis < 3; axis += 1) {
      const value = positions[at + axis] ?? 0;
      min[axis] = Math.min(min[axis] ?? Infinity, value);
      max[axis] = Math.max(max[axis] ?? -Infinity, value);
    }
  }
  return { min, max };
}

describe('the placeholder kit', () => {
  it('builds the triangles three built for each shape', () => {
    // Box 12, cylinder of 8 sides 16 + 16, cone of 6 sides 6 + 6, icosahedron 20, gable 8.
    expect(triangleCount(mergeParts([part('box')]))).toBe(12);
    expect(triangleCount(mergeParts([part('cylinder')]))).toBe(32);
    expect(triangleCount(mergeParts([part('cone')]))).toBe(12);
    expect(triangleCount(mergeParts([part('ball')]))).toBe(20);
    expect(triangleCount(mergeParts([part('pyramid')]))).toBe(8);
    expect(triangleCount(mergeParts([part('gable')]))).toBe(8);
    expect(triangleCount(mergeParts([part('box', { hidden: true })]))).toBe(0);
    // three's icosahedron of detail 1 cuts every face in four.
    expect(icosahedronTriangles(0.5, 1).length / 9).toBe(80);
  });

  it('stands every shape on its base, one meter wide, tall, and deep', () => {
    for (const shape of ['box', 'pyramid', 'gable'] as const) {
      const { min, max } = bounds(mergeParts([part(shape)]).positions);
      expect(min.map((value) => Number(value.toFixed(6)))).toEqual([-0.5, 0, -0.5]);
      expect(max.map((value) => Number(value.toFixed(6)))).toEqual([0.5, 1, 0.5]);
    }
  });

  it('starts a cylinder side at +Z and turns it toward +X, as three did', () => {
    const triangles = cylinderTriangles(0.5, 0.5, 1, 4);
    const points = new Set<string>();
    for (let at = 0; at < triangles.length; at += 3) {
      points.add(
        [triangles[at], triangles[at + 1], triangles[at + 2]]
          // Rounded, with tiny values as plain zeros (sin(pi) is 1.2e-16, not 0).
          .map((value) => (Math.abs(value ?? 0) < 5e-4 ? 0 : (value ?? 0)).toFixed(3))
          .join(','),
      );
    }
    // Corners at 0, 90, 180, and 270 degrees from +Z: on the axes, not between them.
    for (const corner of ['0.000,0.000,0.500', '0.500,0.000,0.000', '0.000,0.000,-0.500']) {
      expect(points.has(corner), corner).toBe(true);
    }
  });

  it('faces every triangle of a closed shape outward', () => {
    for (const shape of ['box', 'cylinder', 'cone', 'ball', 'pyramid'] as const) {
      const { positions, normals } = mergeParts([part(shape)]);
      for (let at = 0; at < positions.length; at += 9) {
        const center = [0, 1, 2].map(
          (axis) =>
            ((positions[at + axis] ?? 0) +
              (positions[at + 3 + axis] ?? 0) +
              (positions[at + 6 + axis] ?? 0)) /
            3,
        );
        const out =
          (center[0] ?? 0) * (normals[at] ?? 0) +
          ((center[1] ?? 0) - 0.5) * (normals[at + 1] ?? 0) +
          (center[2] ?? 0) * (normals[at + 2] ?? 0);
        expect(out, shape).toBeGreaterThan(0);
      }
    }
  });

  it('places, sizes, and turns a part about its base, in linear vertex colors', () => {
    const merged = mergeParts([
      part('box', { size: [2, 3, 4], at: [10, 1, -5], turn: Math.PI / 2 }),
    ]);
    const { min, max } = bounds(merged.positions);
    // A quarter turn swaps width and depth.
    expect(min[0]).toBeCloseTo(8, 5);
    expect(max[0]).toBeCloseTo(12, 5);
    expect(min[1]).toBeCloseTo(1, 5);
    expect(max[1]).toBeCloseTo(4, 5);
    expect(min[2]).toBeCloseTo(-6, 5);
    expect(max[2]).toBeCloseTo(-4, 5);
    expect(merged.colors[0]).toBeCloseTo(1, 6);
    expect(merged.colors[1]).toBeCloseTo(srgbToLinear(128 / 255), 6);
    expect(merged.colors[2]).toBe(0);
    expect(merged.colors[3]).toBe(1);
  });

  it('turns merged parts into a mesh of the same vertices', () => {
    const device = new NullGraphicsDevice({ width: 1, height: 1 });
    const merged = mergeParts([part('box'), part('cone')]);
    const mesh = meshFromArrays(device, merged);
    const positions: number[] = [];
    expect(mesh.getPositions(positions)).toBe(merged.vertexCount);
    expect(mesh.aabb.halfExtents.y).toBeCloseTo(0.5, 5);
    mesh.destroy();
  });
});
