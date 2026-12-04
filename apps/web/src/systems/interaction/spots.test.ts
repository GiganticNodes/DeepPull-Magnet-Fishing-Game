import { afterEach, describe, expect, it } from 'vitest';

import { useLocationStore, type MountedLocation } from '../../state/location-store.ts';
import { lakeFrame, type LocationData } from '../locations/location-data.ts';
import { lakeSite } from '../world-layout.ts';
import { registeredInteractables } from './registry.ts';
import { fishingApproachOf, registerFishingSpots } from './spots.ts';

function spotOf(lakeId: number) {
  return [...registeredInteractables()].find((entry) => entry.id === `fishing:${lakeId}`);
}

/** A City River location in the store, with its approach at the foot of the dock. */
function cityRiver(approach: { x: number; z: number }): MountedLocation {
  const data = { location: 'city-river', lakeId: 3 } as unknown as LocationData;
  return {
    data,
    frame: lakeFrame(3),
    stance: { x: 0, y: 4.46, z: 0, heading: 0 },
    approach,
    colliders: new Set(),
  };
}

afterEach(() => {
  useLocationStore.setState({ loaded: {} });
});

describe('fishing spots', () => {
  it('stand at the placeholder spot until the lake location is in the scene', () => {
    const remove = registerFishingSpots();
    expect(spotOf(3)?.position).toEqual(lakeSite(3).fishingSpot);
    const mounted = cityRiver({ x: 12, z: 34 });
    useLocationStore.getState().mount('city-river', mounted);
    expect(spotOf(3)?.position).toEqual({ x: 12, z: 34 });
    // Other lakes keep theirs.
    expect(spotOf(1)?.position).toEqual(lakeSite(1).fishingSpot);
    useLocationStore.getState().unmount('city-river', mounted);
    expect(spotOf(3)?.position).toEqual(lakeSite(3).fishingSpot);
    remove();
    expect(spotOf(3)).toBeUndefined();
  });

  it('use the approach of a mounted location', () => {
    expect(fishingApproachOf(2, undefined)).toEqual(lakeSite(2).fishingSpot);
    expect(fishingApproachOf(3, cityRiver({ x: 1, z: 2 }))).toEqual({ x: 1, z: 2 });
  });
});
