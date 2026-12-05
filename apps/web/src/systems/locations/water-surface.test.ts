import { CREEK_TOWARD_METERS } from '@deeppull/game-data';
import { describe, expect, it } from 'vitest';

import { channelCorridors, lakeSite, terrainHeight } from '../world-layout.ts';
import {
  CHANNEL_TAPER_METERS,
  PLACEHOLDER_CREEK_WATER_LEVEL,
  channelGroundAt,
  channelWaterAt,
  channelWaters,
  sectionHeight,
} from './channel-water.ts';
import { frameToWorld } from './location-data.ts';
import { channelGround, placeholderWaterLevel, waterSurfaceAt } from './water-surface.ts';

const creekCorridor = () => {
  const corridor = channelCorridors().find((candidate) => candidate.id === 'creek');
  if (corridor === undefined) throw new Error('The region has no creek.');
  return corridor;
};

describe('the water of the channels', () => {
  it('draws the creek always and the City River only with its location', () => {
    const waters = channelWaters({});
    expect(waters.map((water) => water.corridor.id)).toEqual(['creek']);
    expect(waters[0]?.level).toBe(PLACEHOLDER_CREEK_WATER_LEVEL);
  });

  it('reads a cross section between its points, and nothing outside it', () => {
    const section = [
      [-4, 0],
      [-2, -1],
      [2, -1],
      [4, 0],
    ] as const;
    expect(sectionHeight(section, -3)).toBeCloseTo(-0.5, 9);
    expect(sectionHeight(section, 0)).toBe(-1);
    expect(sectionHeight(section, 5)).toBeUndefined();
  });

  it('finds the placeholder creek bed under its water, and the banks beside it', () => {
    const [creek] = channelWaters({});
    if (creek === undefined) throw new Error('No creek.');
    // 100 meters along the creek from the bridge, over the middle of the bed.
    const middle = frameToWorld(creekCorridor(), 100, 0);
    expect(channelWaterAt(creek, middle.x, middle.z)).toEqual({
      level: PLACEHOLDER_CREEK_WATER_LEVEL,
      bed: -0.9,
    });
    // On the bank, above the water: ground of the channel, but no water.
    const bank = frameToWorld(creekCorridor(), 100, 2.9);
    expect(channelWaterAt(creek, bank.x, bank.z)).toBeUndefined();
    expect(channelGroundAt(creek, bank.x, bank.z)).toBeLessThan(0);
    // Past the banks the region's own ground is the ground.
    const field = frameToWorld(creekCorridor(), 100, CREEK_TOWARD_METERS[1] + 1);
    expect(channelGroundAt(creek, field.x, field.z)).toBeUndefined();
  });

  it('rises to the banks at its ends, as the strip is drawn', () => {
    const [creek] = channelWaters({});
    if (creek === undefined) throw new Error('No creek.');
    const corridor = creekCorridor();
    const end = frameToWorld(corridor, corridor.halfLength - 1, 0);
    expect(channelGroundAt(creek, end.x, end.z)).toBeGreaterThan(-0.05);
    const before = frameToWorld(corridor, corridor.halfLength - CHANNEL_TAPER_METERS - 1, 0);
    expect(channelGroundAt(creek, before.x, before.z)).toBeCloseTo(-0.9, 9);
    const beyond = frameToWorld(corridor, corridor.halfLength + 1, 0);
    expect(channelGroundAt(creek, beyond.x, beyond.z)).toBeUndefined();
  });
});

describe('the water surface at a point', () => {
  it('is the creek over the creek, with its bed', () => {
    const middle = frameToWorld(creekCorridor(), 100, 0);
    const water = waterSurfaceAt({}, middle.x, middle.z);
    expect(water).toMatchObject({
      kind: 'channel',
      level: PLACEHOLDER_CREEK_WATER_LEVEL,
      bed: -0.9,
    });
    expect(channelGround({}, middle.x, middle.z)).toBe(-0.9);
  });

  it('is the placeholder water of a lake whose location is not in the scene', () => {
    const site = lakeSite(1);
    const water = waterSurfaceAt({}, site.center.x, site.center.z);
    expect(terrainHeight(site.center.x, site.center.z)).toBeLessThan(site.waterLevel);
    // Drawn a little over the lake's level, and swum at the height it is drawn.
    expect(water).toMatchObject({ kind: 'lake', level: placeholderWaterLevel(1) });
    expect(placeholderWaterLevel(1)).toBeCloseTo(site.waterLevel + 0.02, 6);
    expect(water?.bed).toBe(terrainHeight(site.center.x, site.center.z));
  });

  it('is nothing on dry land', () => {
    expect(waterSurfaceAt({}, 0, 0)).toBeUndefined();
    expect(channelGround({}, 0, 0)).toBeUndefined();
  });
});
