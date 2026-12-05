import { describe, expect, it } from 'vitest';

import {
  CHASE_FOV,
  CHASE_FOV_AT_SPEED,
  CHASE_MAX_LAG_METERS,
  CHASE_POSITION_DAMPING,
  CHASE_PULL_BACK_METERS,
  chaseDamping,
  chaseFov,
  chasePullBack,
} from './chase-camera.ts';

describe('chase camera at speed', () => {
  const top = 30;

  it('widens the view and pulls back with speed, gently at town speeds', () => {
    expect(chaseFov(0, top, false)).toBe(CHASE_FOV);
    expect(chaseFov(top, top, false)).toBeCloseTo(CHASE_FOV_AT_SPEED);
    expect(chaseFov(-top, top, false)).toBeCloseTo(CHASE_FOV_AT_SPEED);
    expect(chaseFov(top * 0.25, top, false) - CHASE_FOV).toBeLessThan(
      (CHASE_FOV_AT_SPEED - CHASE_FOV) * 0.2,
    );
    expect(chasePullBack(0, top, false)).toBe(0);
    expect(chasePullBack(top * 2, top, false)).toBeCloseTo(CHASE_PULL_BACK_METERS);
    expect(chasePullBack(top * 0.5, top, false)).toBeCloseTo(CHASE_PULL_BACK_METERS / 2);
  });

  it('never moves the view with reduced motion', () => {
    expect(chaseFov(top, top, true)).toBe(CHASE_FOV);
    expect(chasePullBack(top, top, true)).toBe(0);
  });

  it('stiffens at speed so that the camera trails its place by a bounded lag', () => {
    expect(chaseDamping(0)).toBe(CHASE_POSITION_DAMPING);
    expect(chaseDamping(5)).toBe(CHASE_POSITION_DAMPING);
    for (const speed of [15, 30, -30, 40]) {
      // The steady lag of an exponential follower is speed over damping.
      expect(Math.abs(speed) / chaseDamping(speed)).toBeLessThanOrEqual(CHASE_MAX_LAG_METERS);
    }
  });
});
