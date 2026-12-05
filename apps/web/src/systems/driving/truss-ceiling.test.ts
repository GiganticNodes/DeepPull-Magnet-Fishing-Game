import { TOOL_CLASSES, isToolAllowed } from '@deeppull/game-data';
import { describe, expect, it } from 'vitest';

import type { BridgeDeck } from '../../state/location-store.ts';
import { frameToWorld, type LocationFrame } from '../locations/location-data.ts';
import { chaseRigOf } from './chase-camera.ts';
import { TRUSS_CEILING_MARGIN, TRUSS_CEILING_SLOPE, trussCeiling } from './truss-ceiling.ts';
import { VEHICLE_SPECS } from './vehicle-specs.ts';

const FRAME: LocationFrame = { origin: { x: 120, z: -40 }, heading: 0.7 };
const DECK: BridgeDeck = {
  frame: FRAME,
  profile: [
    [-20, 0],
    [-7, 1.39],
    [7, 1.39],
    [20, 0],
  ],
  clearance: { deckTop: 1.39, width: 4.84, height: 4.33, from: -4.98, to: 4.98 },
};
const UNDER = 1.39 + 4.33 - TRUSS_CEILING_MARGIN;

function at(across: number, toward: number): number {
  const place = frameToWorld(FRAME, across, toward);
  return trussCeiling(DECK, place.x, place.z);
}

describe('the roof over the chase camera at the Bridge Creek truss', () => {
  it('leaves the camera alone without a mounted bridge', () => {
    expect(trussCeiling(undefined, 0, 0)).toBe(Number.POSITIVE_INFINITY);
  });

  it('keeps the camera under the bracing anywhere over the roadway of the deck', () => {
    for (const toward of [-4.98, -2, 0, 3, 4.98]) {
      for (const across of [-2.42, 0, 1.5, 2.42]) {
        expect(at(across, toward)).toBeCloseTo(UNDER, 9);
      }
    }
  });

  it('rises gently out of the truss, along and across the road', () => {
    expect(at(0, -4.98 - 2)).toBeCloseTo(UNDER + 2 * TRUSS_CEILING_SLOPE, 9);
    expect(at(0, 4.98 + 10)).toBeCloseTo(UNDER + 10 * TRUSS_CEILING_SLOPE, 9);
    expect(at(2.42 + 3, 0)).toBeCloseTo(UNDER + 3 * TRUSS_CEILING_SLOPE, 9);
    // No step anywhere: a small move never changes the roof by more than the slope allows.
    for (let toward = -12; toward < 12; toward += 0.1) {
      expect(Math.abs(at(1, toward + 0.1) - at(1, toward))).toBeLessThanOrEqual(
        0.1 * TRUSS_CEILING_SLOPE + 1e-9,
      );
    }
  });

  it('lets each vehicle of the pond road keep a view over its roof while it crosses', () => {
    for (const toolClass of TOOL_CLASSES.filter((each) => isToolAllowed(1, each))) {
      const spec = VEHICLE_SPECS[toolClass];
      const rig = chaseRigOf(spec);
      // Over the roof of the vehicle and the point the camera looks at, under the truss.
      expect(UNDER - DECK.clearance.deckTop).toBeGreaterThan(spec.overallHeight + 0.25);
      expect(UNDER - DECK.clearance.deckTop).toBeGreaterThan(rig.lookUp);
      // Far behind a vehicle on the middle of the deck the roof is no lower than its rig wants.
      const behind = at(0, -(rig.back + 4.98));
      expect(behind).toBeGreaterThan(DECK.clearance.deckTop + rig.up);
    }
  });
});
