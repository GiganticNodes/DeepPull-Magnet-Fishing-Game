import { readFileSync } from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { glbGeometry } from './glb-geometry.ts';
import { modelSlotOf } from './manifest.ts';

const PUBLIC = path.resolve(import.meta.dirname, '..', '..', 'public');

/** The bounds of a geometry's vertices. */
function bounds(positions: ArrayLike<number>) {
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (let at = 0; at + 2 < positions.length; at += 3) {
    for (let axis = 0; axis < 3; axis += 1) {
      const value = positions[at + axis] ?? 0;
      min[axis] = Math.min(min[axis] ?? Infinity, value);
      max[axis] = Math.max(max[axis] ?? -Infinity, value);
    }
  }
  return { min, max };
}

/** The bounds of the finest level a GLB's JSON states for its position accessors. */
function statedBounds(file: Uint8Array) {
  const view = new DataView(file.buffer, file.byteOffset, file.byteLength);
  const json = JSON.parse(
    new TextDecoder().decode(file.subarray(20, 20 + view.getUint32(12, true))),
  ) as {
    nodes: { name?: string; mesh?: number; translation?: number[]; scale?: number[] }[];
    meshes: { primitives: { attributes: { POSITION: number } }[] }[];
    accessors: { min: number[]; max: number[]; normalized?: boolean; componentType: number }[];
  };
  const node = json.nodes.find((candidate) => candidate.name?.endsWith('_LOD0'));
  if (node?.mesh === undefined) throw new Error('No finest level.');
  const accessor = json.accessors[json.meshes[node.mesh]?.primitives[0]?.attributes.POSITION ?? 0];
  if (accessor === undefined) throw new Error('No positions.');
  // Normalized shorts, scaled and moved by the node (KHR_mesh_quantization).
  const unit = accessor.normalized === true && accessor.componentType === 5122 ? 32767 : 1;
  const scale = node.scale ?? [1, 1, 1];
  const move = node.translation ?? [0, 0, 0];
  const at = (values: number[], axis: number) =>
    ((values[axis] ?? 0) / unit) * (scale[axis] ?? 1) + (move[axis] ?? 0);
  return {
    min: [0, 1, 2].map((axis) => at(accessor.min, axis)),
    max: [0, 1, 2].map((axis) => at(accessor.max, axis)),
  };
}

describe.skipIf(!modelSlotOf('museum').available)('reading a shipped GLB', () => {
  it('decodes the compressed, quantized finest level where the file says it lies', async () => {
    const file = readFileSync(path.join(PUBLIC, modelSlotOf('museum').path));
    const geometry = await glbGeometry(file);
    expect(geometry.indices?.length ?? 0).toBeGreaterThan(0);
    expect((geometry.indices?.length ?? 0) % 3).toBe(0);
    const read = bounds(geometry.positions);
    const stated = statedBounds(file);
    for (let axis = 0; axis < 3; axis += 1) {
      expect(read.min[axis]).toBeCloseTo(stated.min[axis] ?? 0, 2);
      expect(read.max[axis]).toBeCloseTo(stated.max[axis] ?? 0, 2);
    }
    // The museum stands on its base.
    expect(read.min[1]).toBeCloseTo(0, 2);
  });
});

describe.skipIf(!modelSlotOf('curator').available)('reading a skinned GLB', () => {
  it('poses the skin in its bind pose: a person of real height on its soles', async () => {
    const geometry = await glbGeometry(
      readFileSync(path.join(PUBLIC, modelSlotOf('curator').path)),
    );
    const read = bounds(geometry.positions);
    expect(read.min[1]).toBeCloseTo(0, 1);
    expect(read.max[1]).toBeGreaterThan(1.5);
    expect(read.max[1]).toBeLessThan(2);
  });
});

it('refuses a file that is not a GLB', async () => {
  await expect(glbGeometry(new Uint8Array(16))).rejects.toThrow(/Not a GLB/);
});
