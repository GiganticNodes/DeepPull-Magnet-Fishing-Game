import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { modelSlotOf } from '../../assets/manifest.ts';
import { VEHICLE_SPECS } from '../../systems/driving/vehicle-specs.ts';
import { LAMP_NODES } from './vehicle-lamps.ts';

/** The folder the site serves `/assets/...` from. */
const PUBLIC = path.resolve(import.meta.dirname, '..', '..', '..', 'public');

interface GltfNode {
  readonly name?: string;
  readonly mesh?: number;
  readonly children?: readonly number[];
}

/** The node list of a GLB file's JSON chunk. */
function glbNodes(file: string): readonly GltfNode[] {
  const bytes = readFileSync(file);
  const length = bytes.readUInt32LE(12);
  const json = JSON.parse(bytes.subarray(20, 20 + length).toString('utf8')) as {
    nodes?: GltfNode[];
  };
  return json.nodes ?? [];
}

describe('the lamp nodes of the drivable vehicles', () => {
  const slots = [...new Set(Object.values(VEHICLE_SPECS).map((spec) => spec.slot))];

  it('name every vehicle the player can drive', () => {
    expect(slots).toEqual(['starter-car', 'pickup', 'heavy-truck', 'crane-truck']);
  });

  for (const slot of slots) {
    const model = modelSlotOf(slot);
    const file = path.join(PUBLIC, model.path);
    it.skipIf(!model.available || !existsSync(file))(
      `${slot}: has lamp_head, lamp_tail, and lamp_reverse, each with a mesh per level`,
      () => {
        const nodes = glbNodes(file);
        for (const name of LAMP_NODES) {
          const node = nodes.find((candidate) => candidate.name === name);
          expect(node, `${slot} ${name}`).toBeDefined();
          const levels = (node?.children ?? [])
            .map((child) => nodes[child])
            .filter((child) => child?.mesh !== undefined)
            .map((child) => child?.name);
          expect(levels, `${slot} ${name}`).toContain(`${name}_LOD0`);
        }
      },
    );
  }
});
