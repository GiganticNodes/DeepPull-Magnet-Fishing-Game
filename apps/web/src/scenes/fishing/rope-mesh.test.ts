import { describe, expect, it } from 'vitest';

import { ROPE_SIDES, ropeIndices, ropeTube } from './rope-mesh.ts';

describe('the rope tube', () => {
  it('has two triangles per side per segment, all inside the vertices', () => {
    const indices = ropeIndices(5);
    expect(indices.length).toBe(4 * ROPE_SIDES * 6);
    expect(Math.max(...indices)).toBe(5 * ROPE_SIDES - 1);
    expect(ropeIndices(1).length).toBe(0);
  });

  it('rings each point of the line at the radius, square to the line', () => {
    const line = new Float32Array([0, 0, 0, 0, 0, 1, 0, 0, 2]);
    const positions = new Float32Array(3 * ROPE_SIDES * 3);
    const normals = new Float32Array(3 * ROPE_SIDES * 3);
    ropeTube(line, 3, 0.1, positions, normals);
    for (let vertex = 0; vertex < 3 * ROPE_SIDES; vertex += 1) {
      const point = Math.floor(vertex / ROPE_SIDES);
      const dx = (positions[vertex * 3] ?? 0) - 0;
      const dy = (positions[vertex * 3 + 1] ?? 0) - 0;
      const dz = (positions[vertex * 3 + 2] ?? 0) - point;
      expect(Math.hypot(dx, dy, dz)).toBeCloseTo(0.1, 5);
      expect(dz).toBeCloseTo(0, 5);
      expect(Math.hypot(normals[vertex * 3] ?? 0, normals[vertex * 3 + 1] ?? 0)).toBeCloseTo(1, 5);
    }
  });

  it('rings a plumb line too', () => {
    const line = new Float32Array([0, 2, 0, 0, 1, 0]);
    const positions = new Float32Array(2 * ROPE_SIDES * 3);
    const normals = new Float32Array(2 * ROPE_SIDES * 3);
    ropeTube(line, 2, 0.05, positions, normals);
    expect(positions.every((value) => Number.isFinite(value))).toBe(true);
    expect(positions[1]).toBeCloseTo(2, 5);
  });
});
