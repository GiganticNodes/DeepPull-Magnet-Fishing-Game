import { describe, expect, it } from 'vitest';

import { bridgeOf, lakeSite, pointAlong } from '../world-layout.ts';
import {
  SPOT_IDS,
  SPOT_NAMES,
  isCustomSpot,
  resolveSpot,
  spotIdOf,
  spotKey,
  spotLocation,
  type StanceInfo,
} from './spots.ts';

describe('spot names', () => {
  it('reads names in any case and spacing', () => {
    expect(spotKey('  Village Pond   jetty ')).toBe('village-pond-jetty');
    expect(spotIdOf('Village Pond jetty')).toBe('village-pond-jetty');
    expect(spotIdOf('BRIDGE CREEK BRIDGE')).toBe('bridge-creek');
    expect(spotIdOf('quay')).toBe('city-river-quay');
    expect(spotIdOf('nowhere')).toBeUndefined();
  });

  it('finds every spot by its own name', () => {
    for (const id of SPOT_IDS) expect(spotIdOf(SPOT_NAMES[id])).toBe(id);
  });

  it('names the locations a spot needs in the scene', () => {
    expect(spotLocation('village-pond-jetty')).toBe('village-pond');
    expect(spotLocation('city-river-quay')).toBe('city-river');
    expect(spotLocation('bridge-creek')).toBe('bridge-creek');
    expect(spotLocation('town-square')).toBeUndefined();
  });
});

describe('resolveSpot', () => {
  it('resolves every named spot to a finite pose', () => {
    for (const id of SPOT_IDS) {
      const target = resolveSpot(id);
      expect(target.id).toBe(id);
      for (const value of [target.pose.x, target.pose.z, target.pose.heading]) {
        expect(Number.isFinite(value)).toBe(true);
      }
    }
  });

  it('stands a lake spot at the layout fishing spot until the location is mounted', () => {
    const target = resolveSpot('Village Pond jetty');
    const site = lakeSite(1);
    expect(target.provisional).toBe(true);
    expect(target.pose.x).toBeCloseTo(site.fishingSpot.x);
    expect(target.pose.z).toBeCloseTo(site.fishingSpot.z);
  });

  it('stands on a mounted stance at its height, facing the way the angler casts', () => {
    const stance = { x: 10, y: 4.5, z: -20, heading: 1.2 };
    const info: StanceInfo = { stance, approach: { x: 10, z: -20 } };
    const target = resolveSpot('quay', (slug) => (slug === 'city-river' ? info : undefined));
    expect(target).toMatchObject({
      id: 'city-river-quay',
      pose: { x: 10, z: -20, heading: 1.2 },
      y: 4.5,
      location: 'city-river',
      provisional: false,
    });
  });

  it('stands at the approach of a high deck, on the ground there', () => {
    const info: StanceInfo = {
      stance: { x: 0, y: 3, z: 0, heading: 0.5 },
      approach: { x: 2, z: -3 },
    };
    const target = resolveSpot('pond', () => info);
    expect(target.pose).toEqual({ x: 2, z: -3, heading: 0.5 });
    expect(target.y).toBeUndefined();
  });

  it('looks along the road at the Bridge Creek span from before it', () => {
    const span = bridgeOf(1);
    if (span === undefined) throw new Error('no bridge');
    const target = resolveSpot('Bridge Creek bridge');
    const middle = pointAlong(1, (span.start + span.end) / 2);
    const toward = Math.atan2(middle.x - target.pose.x, middle.z - target.pose.z);
    expect(target.pose.heading).toBeCloseTo(toward);
    expect(Math.hypot(middle.x - target.pose.x, middle.z - target.pose.z)).toBeGreaterThan(15);
  });

  it('takes a custom pose and refuses a malformed one', () => {
    expect(resolveSpot({ x: 1, z: 2, heading: 3 }).pose).toEqual({ x: 1, z: 2, heading: 3 });
    expect(resolveSpot({ x: 1, z: 2 }).pose.heading).toBe(0);
    expect(isCustomSpot({ x: 1 })).toBe(false);
    expect(() => resolveSpot({ x: Number.NaN, z: 0 })).toThrow(RangeError);
    expect(() => resolveSpot('the moon')).toThrow(/No spot named/);
  });
});
