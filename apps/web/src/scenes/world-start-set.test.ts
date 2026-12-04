import { LAKE } from '@deeppull/game-data';
import { describe, expect, it } from 'vitest';

import { BRIDGE_CREEK, lakeLocation, modelSlotOf } from '../assets/manifest.ts';
import { CHARACTER_SLOTS } from '../entities/characters/roster.ts';
import { LOT_MODELS } from '../systems/placement/roadside-lots.ts';
import { TOWN_BUILDINGS } from './town/town-layout.ts';
import { locationsToPrefetch, worldStartSet, type StartView } from './world-start-set.ts';

const TOWN: StartView = { area: 0, vehicleClass: 1, cosmeticsEquipped: 0n };

describe('worldStartSet', () => {
  it('holds the player, the vehicle, Town, its people and props, the scatter, and the lots', () => {
    const ids = worldStartSet(TOWN);
    expect(ids).toContain('player');
    expect(ids).toContain('starter-car');
    for (const building of TOWN_BUILDINGS) expect(ids).toContain(building.id);
    for (const id of Object.values(CHARACTER_SLOTS)) expect(ids).toContain(id);
    for (const id of ['bench', 'lamp-post', 'merchant-counter', 'counter-scale'] as const) {
      expect(ids).toContain(id);
    }
    for (const id of ['tree-broadleaf', 'tree-conifer', 'bush', 'rock-small'] as const) {
      expect(ids).toContain(id);
    }
    for (const id of LOT_MODELS) expect(ids).toContain(id);
  });

  it('takes the vehicle of the player and lists each model once, shipped only', () => {
    const ids = worldStartSet({ ...TOWN, vehicleClass: 4 });
    expect(ids).toContain('crane-truck');
    expect(ids).not.toContain('starter-car');
    expect(new Set(ids).size).toBe(ids.length);
    for (const id of ids) expect(modelSlotOf(id).available).toBe(true);
  });
});

describe('locationsToPrefetch', () => {
  it('asks for nothing in Town without a trip', () => {
    expect(locationsToPrefetch(TOWN)).toEqual([]);
  });

  it('asks for the lake the player stands at', () => {
    expect(locationsToPrefetch({ ...TOWN, area: LAKE.quarryLake })).toEqual([
      lakeLocation(LAKE.quarryLake),
    ]);
  });

  it('asks for the destination of a trip and the creek its road crosses', () => {
    expect(
      locationsToPrefetch({ ...TOWN, area: 'road', trip: { from: 0, to: LAKE.villagePond } }),
    ).toEqual([lakeLocation(LAKE.villagePond), BRIDGE_CREEK]);
    expect(
      locationsToPrefetch({ ...TOWN, area: 'road', trip: { from: 0, to: LAKE.forestLake } }),
    ).toEqual([lakeLocation(LAKE.forestLake)]);
  });

  it('asks for the creek on the way back from the pond, and nothing for Town', () => {
    expect(
      locationsToPrefetch({
        ...TOWN,
        area: LAKE.villagePond,
        trip: { from: LAKE.villagePond, to: 0 },
      }),
    ).toEqual([lakeLocation(LAKE.villagePond), BRIDGE_CREEK]);
  });
});
