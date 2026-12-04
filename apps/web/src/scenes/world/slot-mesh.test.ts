import {
  Mesh,
  NullGraphicsDevice,
  SEMANTIC_COLOR,
  SEMANTIC_NORMAL,
  SEMANTIC_POSITION,
} from 'playcanvas';
import { describe, expect, it } from 'vitest';

import { mergeMeshes } from './slot-mesh.ts';

const device = new NullGraphicsDevice({ width: 1, height: 1 });

function triangle(x: number, withColor: boolean, indexed: boolean): Mesh {
  const mesh = new Mesh(device);
  mesh.setPositions([x, 0, 0, x + 1, 0, 0, x, 1, 0]);
  mesh.setNormals([0, 0, 1, 0, 0, 1, 0, 0, 1]);
  if (withColor) mesh.setVertexStream(SEMANTIC_COLOR, [1, 0, 0, 1, 0, 0, 1, 0, 0], 3);
  if (indexed) mesh.setIndices([0, 1, 2]);
  mesh.update();
  return mesh;
}

describe('slot meshes', () => {
  it('merge the meshes of a level into one, with the indices of each moved along', () => {
    const merged = mergeMeshes(device, [triangle(0, false, true), triangle(5, false, true)]);
    expect(merged).toBeDefined();
    const positions: number[] = [];
    merged?.getVertexStream(SEMANTIC_POSITION, positions);
    expect(positions.slice(9, 12)).toEqual([5, 0, 0]);
    const normals: number[] = [];
    expect(merged?.getVertexStream(SEMANTIC_NORMAL, normals)).toBe(6);
    const indices: number[] = [];
    merged?.getIndices(indices);
    expect(indices).toEqual([0, 1, 2, 3, 4, 5]);
  });

  it('refuse meshes with different streams or indexing, as three did', () => {
    expect(
      mergeMeshes(device, [triangle(0, true, true), triangle(1, false, true)]),
    ).toBeUndefined();
    expect(
      mergeMeshes(device, [triangle(0, false, true), triangle(1, false, false)]),
    ).toBeUndefined();
    expect(mergeMeshes(device, [])).toBeUndefined();
  });
});
