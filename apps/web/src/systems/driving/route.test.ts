import { readFileSync } from 'node:fs';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { BRIDGE_CREEK, locationAvailable, locationPath } from '../../assets/manifest.ts';
import {
  bridgeCreekDeck,
  useLocationStore,
  type MountedLocation,
} from '../../state/location-store.ts';
import { frameOf, frameToWorld, parseLocation } from '../locations/location-data.ts';
import { CREEK_APRON_METERS } from '../terrain/road-apron.ts';
import { ROAD_LIFT } from '../terrain/road-mesh.ts';
import { bridgeOf, pointAlong } from '../world-layout.ts';
import { bridgeDeckHeight, groundHeight } from './route.ts';

const PUBLIC = path.resolve(import.meta.dirname, '..', '..', '..', 'public');

/** A ramp up to a 1.39 m deck, level for 6.9 m to each side of the middle, eased at both ends. */
const PROFILE = [
  [-20, 0],
  [-14, 0.6],
  [-10, 1.19],
  [-7, 1.39],
  [7, 1.39],
  [10, 1.19],
  [14, 0.6],
  [20, 0],
] as const;

function mountCreek(): MountedLocation {
  const raw = JSON.parse(
    readFileSync(path.join(PUBLIC, locationPath(BRIDGE_CREEK)), 'utf8'),
  ) as unknown;
  const data = parseLocation(raw, BRIDGE_CREEK);
  const mounted: MountedLocation = {
    data,
    frame: frameOf(data),
    stance: undefined,
    approach: undefined,
    colliders: new Set(),
  };
  useLocationStore.getState().mount(BRIDGE_CREEK, mounted);
  return mounted;
}

afterEach(() => {
  const mounted = useLocationStore.getState().loaded[BRIDGE_CREEK];
  if (mounted !== undefined) useLocationStore.getState().unmount(BRIDGE_CREEK, mounted);
});

describe('the bridge deck', () => {
  it('lies level with the road for the placeholder bridge', () => {
    expect(bridgeDeckHeight(0, undefined)).toBe(0);
    expect(bridgeDeckHeight(15, undefined)).toBe(0);
  });

  it('follows the measured road profile of the Bridge Creek location between its samples', () => {
    expect(bridgeDeckHeight(0, PROFILE)).toBe(1.39);
    expect(bridgeDeckHeight(-7, PROFILE)).toBe(1.39);
    expect(bridgeDeckHeight(12, PROFILE)).toBeCloseTo((1.19 + 0.6) / 2, 9);
    expect(bridgeDeckHeight(20, PROFILE)).toBe(0);
    expect(bridgeDeckHeight(-30, PROFILE)).toBe(0);
  });

  it('carries a wheel on the span only while the creek is in the scene, by default', () => {
    const bridge = bridgeOf(1);
    if (bridge === undefined) throw new Error('The Village Pond road has a bridge.');
    const middle = pointAlong(1, (bridge.start + bridge.end) / 2);
    // Missing, loading, or failed: the placeholder bridge lies level with the road, and a wheel
    // rolls on the crown of its planks.
    expect(bridgeCreekDeck()).toBeUndefined();
    expect(groundHeight(middle.x, middle.z)).toBeCloseTo(ROAD_LIFT + 0.05, 3);
    if (!locationAvailable(BRIDGE_CREEK)) return;
    const mounted = mountCreek();
    const deck = bridgeCreekDeck();
    expect(deck?.profile).toBe(mounted.data.span?.profile);
    // The same deck object every frame.
    expect(bridgeCreekDeck()).toBe(deck);
    expect(groundHeight(middle.x, middle.z)).toBeCloseTo(1.39, 2);
    useLocationStore.getState().unmount(BRIDGE_CREEK, mounted);
    expect(groundHeight(middle.x, middle.z)).toBeCloseTo(ROAD_LIFT + 0.05, 3);
  });

  it.skipIf(!locationAvailable(BRIDGE_CREEK))(
    'follows the eased ramps of the ground the asset pipeline measured, not a straight line',
    () => {
      const mounted = mountCreek();
      const deck = bridgeCreekDeck();
      if (deck === undefined) throw new Error('Bridge Creek ships its road profile.');
      // The ground GLB at 10 m from the middle: 1.19 m, where a straight ramp from 6.9 m to
      // 20 m would give 1.06 m.
      for (const toward of [-10, 10]) {
        const at = frameToWorld(mounted.frame, 0, toward);
        expect(groundHeight(at.x, at.z)).toBeCloseTo(1.19, 1);
        expect(Math.abs(groundHeight(at.x, at.z) - 1.06)).toBeGreaterThan(0.1);
      }
      const bridge = bridgeOf(1);
      if (bridge === undefined) throw new Error('The Village Pond road has a bridge.');
      const before = pointAlong(1, bridge.start - CREEK_APRON_METERS - 5);
      // On the crown of the asphalt before the span, short of the apron that eases it down.
      expect(groundHeight(before.x, before.z)).toBeCloseTo(ROAD_LIFT + 0.06, 3);
      // The deck is level over the bridge and both ends meet the road.
      expect(bridgeDeckHeight(0, deck.profile)).toBeCloseTo(1.39, 2);
      expect(Math.abs(bridgeDeckHeight(-20, deck.profile))).toBeLessThan(0.02);
      expect(Math.abs(bridgeDeckHeight(20, deck.profile))).toBeLessThan(0.02);
    },
  );
});
