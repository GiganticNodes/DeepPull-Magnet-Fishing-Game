import { describe, expect, it } from 'vitest';

import { VEHICLE_SPECS } from './vehicle-specs.ts';
import { SPRAY_MAX_RATE, bowSprayRate, entrySplashSize, wakeRingInterval } from './wade-effects.ts';

const CAR = VEHICLE_SPECS[1];
const TRUCK = VEHICLE_SPECS[3];

describe('the water a wading vehicle throws', () => {
  it('sprays from the bow only while it moves through water, more the faster and deeper', () => {
    expect(bowSprayRate(CAR, 0, 5)).toBe(0);
    expect(bowSprayRate(CAR, 0.3, 0.2)).toBe(0);
    expect(bowSprayRate(CAR, 0.3, 4)).toBeGreaterThan(bowSprayRate(CAR, 0.3, 2));
    expect(bowSprayRate(CAR, 0.4, 2)).toBeGreaterThan(bowSprayRate(CAR, 0.1, 2));
    expect(bowSprayRate(CAR, 2, 30)).toBe(SPRAY_MAX_RATE);
    // Reversing throws water from the tail just the same.
    expect(bowSprayRate(CAR, 0.3, -2)).toBe(bowSprayRate(CAR, 0.3, 2));
  });

  it('rings the surface faster while moving, slowly while it idles', () => {
    expect(wakeRingInterval(0)).toBeGreaterThan(wakeRingInterval(1));
    expect(wakeRingInterval(1)).toBeGreaterThan(wakeRingInterval(5));
    expect(wakeRingInterval(50)).toBeGreaterThan(0.2);
  });

  it('splashes going in at speed, bigger for a faster and wider vehicle', () => {
    expect(entrySplashSize(CAR, 0.3, 1)).toBe(0);
    expect(entrySplashSize(CAR, 0.3, 8)).toBeGreaterThan(entrySplashSize(CAR, 0.3, 3));
    expect(entrySplashSize(TRUCK, 0.3, 8)).toBeGreaterThan(entrySplashSize(CAR, 0.3, 8));
  });
});
