import { describe, expect, it } from 'vitest';

import { lakeSite, placeOf } from '../world-layout.ts';
import type { Trip } from '../world-sync.ts';
import { guideTargetOf } from './use-guide.ts';

const TRIP: Trip = {
  from: 0,
  to: 2,
  startedAt: 100,
  arrivalTime: 167,
  tow: false,
  known: true,
  reached: false,
};

describe('guide target', () => {
  it('leads to the waypoint first', () => {
    expect(guideTargetOf({ x: 5, z: 6, label: 'Museum' }, TRIP)).toEqual({
      kind: 'waypoint',
      x: 5,
      z: 6,
      label: 'Museum',
    });
    expect(guideTargetOf({ x: 5, z: 6 }, undefined)?.label).toBe('Waypoint');
  });

  it('leads to the end of the road of the trip under way', () => {
    const landing = lakeSite(2).landing;
    expect(guideTargetOf(undefined, TRIP)).toEqual({
      kind: 'trip',
      x: landing.x,
      z: landing.z,
      label: 'Forest Lake',
    });
    const home = guideTargetOf(undefined, { ...TRIP, from: 2, to: 0 });
    expect(home).toMatchObject({ kind: 'trip', ...placeOf(0), label: 'Town' });
  });

  it('stays quiet for a tow, after the arrival, and without a trip', () => {
    expect(guideTargetOf(undefined, { ...TRIP, tow: true })).toBeUndefined();
    expect(guideTargetOf(undefined, { ...TRIP, reached: true })).toBeUndefined();
    expect(guideTargetOf(undefined, undefined)).toBeUndefined();
  });
});
