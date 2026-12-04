import { WATER_LEVEL } from '@deeppull/game-data';
import { describe, expect, it } from 'vitest';

import {
  channelCorridors,
  forwardOf,
  lakeSite,
  terrainHeight,
  type ChannelCorridor,
} from '../world-layout.ts';
import { frameToWorld } from './location-data.ts';
import { regionGroundWet, type RiverWater } from './region-water.ts';

function corridor(id: ChannelCorridor['id']): ChannelCorridor {
  const found = channelCorridors().find((candidate) => candidate.id === id);
  if (found === undefined) throw new Error(`No ${id} corridor.`);
  return found;
}

describe('the water of the region ground', () => {
  it('is wet over the bed of a placeholder lake and dry on its bank', () => {
    const center = lakeSite(2).center;
    expect(regionGroundWet(center.x, center.z, terrainHeight(center.x, center.z), undefined)).toBe(
      true,
    );
    const site = lakeSite(2);
    const forward = forwardOf(site.heading);
    const bank = { x: site.center.x - forward.x * 40, z: site.center.z - forward.z * 40 };
    expect(regionGroundWet(bank.x, bank.z, terrainHeight(bank.x, bank.z), undefined)).toBe(false);
    expect(WATER_LEVEL).toBeLessThan(0);
  });

  it('is wet in the creek corridor, where the heightfield stays at the banks height', () => {
    const creek = corridor('creek');
    // 100 m along the creek from the bridge, in its middle and 20 m off to the side.
    const inside = frameToWorld(creek, 100, 0);
    const beside = frameToWorld(creek, 100, 20);
    expect(regionGroundWet(inside.x, inside.z, 0, undefined)).toBe(true);
    expect(regionGroundWet(beside.x, beside.z, 0, undefined)).toBe(false);
  });

  it('is wet over the City River only between the banks of its water', () => {
    const river = corridor('river');
    const water: RiverWater = {
      data: {
        water: { level: -0.5, outline: [] },
        river: {
          axis: 'across',
          crossSection: [
            [-25, 0],
            [-6, 0],
            [-4, -2],
            [4, -2],
            [6, 0],
            [48, 0],
          ],
        },
      } as unknown as RiverWater['data'],
    };
    const middle = frameToWorld(river, 200, 0);
    const plaza = frameToWorld(river, 200, -15);
    expect(regionGroundWet(middle.x, middle.z, 0, water)).toBe(true);
    expect(regionGroundWet(plaza.x, plaza.z, 0, water)).toBe(false);
    // Without the river's location in the scene the region draws no river there.
    expect(regionGroundWet(middle.x, middle.z, 0, undefined)).toBe(false);
  });
});
