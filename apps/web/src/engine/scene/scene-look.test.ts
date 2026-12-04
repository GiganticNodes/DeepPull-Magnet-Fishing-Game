import { describe, expect, it } from 'vitest';

import { lightIntensity } from './scene-look.ts';

/** The linear factor PlayCanvas makes of a light intensity (`Light._updateLinearColor`). */
function playcanvasLinear(intensity: number): number {
  return intensity >= 1 ? intensity : intensity ** 2.2;
}

describe('lightIntensity', () => {
  it('gives the three light divided by pi in linear light, below and above 1', () => {
    for (const three of [0.5, 1.8, 2.4, Math.PI, 6, 12]) {
      expect(playcanvasLinear(lightIntensity(three))).toBeCloseTo(three / Math.PI, 10);
    }
  });

  it('lights the world sun with 0.76, not the 0.55 of 2.4 / pi', () => {
    expect(playcanvasLinear(lightIntensity(2.4))).toBeCloseTo(0.764, 3);
    expect(playcanvasLinear(2.4 / Math.PI)).toBeCloseTo(0.553, 3);
  });
});
