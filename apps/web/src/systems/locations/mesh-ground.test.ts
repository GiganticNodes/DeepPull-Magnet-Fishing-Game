import { describe, expect, it } from 'vitest';

import { meshGround } from './mesh-ground.ts';

/** A square from (0, 0) to (size, size) in x and z, tilted: y = slope * x + base. */
function tiltedSquare(size: number, slope: number, base: number) {
  const vertices = Float32Array.from([
    0,
    base,
    0,
    size,
    base + slope * size,
    0,
    size,
    base + slope * size,
    size,
    0,
    base,
    size,
  ]);
  return { vertices, indices: Uint32Array.from([0, 1, 2, 0, 2, 3]) };
}

describe('meshGround', () => {
  it('reads the height of a sloped mesh anywhere over it, edges included', () => {
    const ground = meshGround([tiltedSquare(10, 0.5, 1)]);
    expect(ground(4, 3)).toBeCloseTo(3, 5);
    expect(ground(0, 0)).toBeCloseTo(1, 5);
    // On the diagonal shared by the two triangles: no crack.
    expect(ground(5, 5)).toBeCloseTo(3.5, 5);
    expect(ground(10, 10)).toBeCloseTo(6, 5);
  });

  it('is undefined off the mesh', () => {
    const ground = meshGround([tiltedSquare(10, 0, 0)]);
    expect(ground(-1, 5)).toBeUndefined();
    expect(ground(5, 11)).toBeUndefined();
    expect(meshGround([])(0, 0)).toBeUndefined();
  });

  it('takes the highest of several meshes and leaves walls out', () => {
    const low = tiltedSquare(10, 0, 0);
    const high = tiltedSquare(4, 0, 2);
    // A wall standing at x = 2: no height of its own.
    const wall = {
      vertices: Float32Array.from([2, 0, 0, 2, 9, 0, 2, 9, 10]),
      indices: Uint32Array.from([0, 1, 2]),
    };
    const ground = meshGround([low, high, wall]);
    expect(ground(1, 1)).toBeCloseTo(2, 5);
    expect(ground(2, 1)).toBeCloseTo(2, 5);
    expect(ground(7, 7)).toBeCloseTo(0, 5);
  });
});
