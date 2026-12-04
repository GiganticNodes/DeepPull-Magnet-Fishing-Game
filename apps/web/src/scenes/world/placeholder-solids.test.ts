import { LAKE, LAKE_IDS } from '@deeppull/game-data';
import { describe, expect, it } from 'vitest';

import { CAMERA_RAY_GROUPS, groupsMeet } from '../../systems/collision/collision-groups.ts';
import { solidCenter } from '../../systems/collision/solid-placement.ts';
import { bridgePose } from '../../systems/terrain/furniture.ts';
import { quayBlocks, shoreProps } from '../../systems/terrain/shores.ts';
import { BRIDGE_ROAD_METERS } from '../../systems/world-layout.ts';
import { bridgeSolids, shoreSolids } from './placeholder-solids.ts';

describe('placeholder solids', () => {
  it('lines the placeholder bridge with railings on both sides of the road', () => {
    const pose = bridgePose();
    if (pose === undefined) throw new Error('The Village Pond road has no bridge.');
    const solids = bridgeSolids();
    expect(solids.length).toBeGreaterThan(0);
    const cos = Math.cos(pose.heading);
    const sin = Math.sin(pose.heading);
    // Across the road, in the bridge's frame, for every collider above the deck.
    const above = solids.flatMap(({ solid }) => {
      if (solid.kind !== 'cuboid' || solid.y - solid.halfY < 0) return [];
      const dx = solid.x - pose.x;
      const dz = solid.z - pose.z;
      return [{ across: dx * cos - dz * sin, top: solid.y + solid.halfY }];
    });
    const left = above.filter((item) => item.across < -BRIDGE_ROAD_METERS / 2);
    const right = above.filter((item) => item.across > BRIDGE_ROAD_METERS / 2);
    expect(left.length).toBeGreaterThan(0);
    expect(right.length).toBeGreaterThan(0);
    // The railings stand high enough to stop a car, and nothing stands on the road itself.
    expect(Math.max(...left.map((item) => item.top))).toBeGreaterThan(1);
    expect(Math.max(...right.map((item) => item.top))).toBeGreaterThan(1);
    expect(above.filter((item) => Math.abs(item.across) < BRIDGE_ROAD_METERS / 2)).toHaveLength(0);
    // The railings do not pull the cameras in; the stone abutments do.
    const thin = solids.filter((item) => !groupsMeet(CAMERA_RAY_GROUPS, item.groups));
    expect(thin.length).toBeGreaterThan(0);
    expect(thin.length).toBeLessThan(solids.length);
  });

  it('makes the boulders, logs, and bollards of every placeholder shore solid, not the reeds', () => {
    for (const lakeId of LAKE_IDS) {
      const props = shoreProps(lakeId);
      const solids = shoreSolids(lakeId).filter((item) => item.key.startsWith('shore:'));
      const solidKinds = new Set(solids.map((item) => props[Number(item.key.split(':')[2])]?.kind));
      expect(solidKinds.has('reed')).toBe(false);
      for (const kind of ['boulder', 'log', 'bollard'] as const) {
        const present = props.some((prop) => prop.kind === kind && prop.scale >= 0.8);
        if (present) expect(solidKinds.has(kind), `${kind} at lake ${lakeId}`).toBe(true);
      }
      // Each collider stands where its prop does.
      for (const item of solids) {
        const prop = props[Number(item.key.split(':')[2])];
        if (prop === undefined) throw new Error(item.key);
        const center = solidCenter(item.solid);
        expect(Math.hypot(center.x - prop.x, center.z - prop.z)).toBeLessThan(2 * prop.scale + 1);
      }
    }
  });

  it("gives City River's quay a top to stand on, a step over the bank", () => {
    const blocks = quayBlocks(LAKE.cityRiver);
    expect(blocks.length).toBeGreaterThan(0);
    const quays = shoreSolids(LAKE.cityRiver).filter((item) => item.key.startsWith('quay:'));
    expect(quays).toHaveLength(blocks.length);
    for (const [index, item] of quays.entries()) {
      const block = blocks[index];
      if (item.solid.kind !== 'cuboid' || block === undefined) throw new Error(item.key);
      expect(item.solid.y + item.solid.halfY).toBeCloseTo(block.y + block.top, 6);
    }
  });
});
