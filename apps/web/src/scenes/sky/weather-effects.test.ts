import { describe, expect, it } from 'vitest';

import { lakeSite } from '../../systems/world-layout.ts';
import { RAIN_STEPS, nearestLake, rainStep, spawnInterval } from './weather-effects.ts';

describe('the rain steps', () => {
  it('is dry below a trace of rain and a downpour at full rain', () => {
    expect(rainStep(0)).toBe(0);
    expect(rainStep(0.1)).toBe(0);
    expect(rainStep(0.2)).toBe(1);
    expect(rainStep(1)).toBe(RAIN_STEPS);
  });

  it('only ever grows with the rain', () => {
    let last = 0;
    for (let rain = 0; rain <= 1; rain += 0.01) {
      const step = rainStep(rain);
      expect(step).toBeGreaterThanOrEqual(last);
      last = step;
    }
  });
});

describe('the spawn interval', () => {
  it('keeps the full count alive at full share, and fewer at less', () => {
    expect(spawnInterval(1_000, 1, 1)).toBeCloseTo(0.001);
    expect(spawnInterval(1_000, 1, 0.5)).toBeCloseTo(0.002);
  });
});

describe('the nearest lake', () => {
  it('finds the lake whose water the camera is near, and none far from all', () => {
    const pond = lakeSite(1).center;
    expect(nearestLake(pond.x + 10, pond.z, 160)).toBe(1);
    expect(nearestLake(0, 0, 50)).toBeUndefined();
  });
});
