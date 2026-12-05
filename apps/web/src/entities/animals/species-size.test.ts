import { readFileSync } from 'node:fs';
import path from 'node:path';

import { beforeAll, describe, expect, it } from 'vitest';

import { glbGeometry } from '../../assets/glb-geometry.ts';
import { modelSlotOf } from '../../assets/manifest.ts';
import { SPECIES_TRAITS } from './species.ts';

const PUBLIC = path.resolve(import.meta.dirname, '..', '..', '..', 'public');

/** The extras of each glTF animation of a GLB file, by animation name. */
function clipExtras(file: Uint8Array): Map<string, Record<string, unknown>> {
  const view = new DataView(file.buffer, file.byteOffset, file.byteLength);
  const length = view.getUint32(12, true);
  const json = JSON.parse(new TextDecoder().decode(file.subarray(20, 20 + length))) as {
    animations?: { name?: string; extras?: Record<string, unknown> }[];
  };
  return new Map((json.animations ?? []).map((clip) => [clip.name ?? '', clip.extras ?? {}]));
}

const cat = modelSlotOf('cat');

describe.skipIf(!cat.available)('the cat at a real size', () => {
  let file: Uint8Array = new Uint8Array(0);
  const box = { minX: 0, maxX: 0, minY: 0, maxY: 0, minZ: 0, maxZ: 0 };

  beforeAll(async () => {
    file = readFileSync(path.join(PUBLIC, cat.path));
    const { positions } = await glbGeometry(file);
    const axis = (offset: number) => {
      const values = Array.from(
        { length: positions.length / 3 },
        (_, i) => positions[i * 3 + offset] ?? 0,
      );
      return [Math.min(...values), Math.max(...values)] as const;
    };
    [box.minX, box.maxX] = axis(0);
    [box.minY, box.maxY] = axis(1);
    [box.minZ, box.maxZ] = axis(2);
  });

  it('stands its ear tips where a domestic cat does, paws on the ground', () => {
    // A domestic cat: ear tips 0.30 to 0.38 m, shoulder 0.23 to 0.28 m.
    expect(box.minY).toBeCloseTo(0, 2);
    expect(box.maxY).toBeGreaterThanOrEqual(0.3);
    expect(box.maxY).toBeLessThanOrEqual(0.38);
  });

  it('keeps its body capsule within the model', () => {
    const traits = SPECIES_TRAITS.cat;
    const width = box.maxX - box.minX;
    // Nose tip to tail tip; the capsule covers the body from the nose to the rump.
    const length = box.maxZ - box.minZ;
    expect(2 * traits.bodyRadius).toBeGreaterThanOrEqual(width * 0.9);
    expect(2 * traits.bodyRadius).toBeLessThanOrEqual(width * 1.4);
    expect(2 * (traits.bodyHalfLength + traits.bodyRadius)).toBeLessThanOrEqual(length);
    expect(2 * (traits.bodyHalfLength + traits.bodyRadius)).toBeGreaterThanOrEqual(length * 0.6);
  });

  it('walks and flees at the speeds its clips were made for', () => {
    const clips = clipExtras(file);
    const walk = Number(clips.get('walk')?.speed);
    const flee = Number(clips.get('flee')?.speed);
    expect(Math.abs(SPECIES_TRAITS.cat.walkSpeed - walk) / walk).toBeLessThan(0.05);
    expect(Math.abs(SPECIES_TRAITS.cat.fleeSpeed - flee) / flee).toBeLessThan(0.05);
  });
});
