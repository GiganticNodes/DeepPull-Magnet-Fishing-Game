import { describe, expect, it } from 'vitest';

import { MACRO_CELLS, MACRO_SIZE, macroNoiseData, wrappedNoise } from './ground-macro.ts';

describe('ground macro noise', () => {
  it('wraps at the edge of the square in every channel', () => {
    for (const cells of MACRO_CELLS) {
      for (const t of [0, 0.13, 0.5, 0.77]) {
        expect(wrappedNoise(0, t, cells, 7)).toBeCloseTo(wrappedNoise(1, t, cells, 7), 9);
        expect(wrappedNoise(t, 0, cells, 7)).toBeCloseTo(wrappedNoise(t, 1, cells, 7), 9);
      }
    }
  });

  it('fills every texel with a spread of values', () => {
    const data = macroNoiseData();
    expect(data.length).toBe(MACRO_SIZE * MACRO_SIZE * 4);
    for (let channel = 0; channel < 4; channel += 1) {
      let low = 255;
      let high = 0;
      for (let at = channel; at < data.length; at += 4) {
        low = Math.min(low, data[at] ?? 0);
        high = Math.max(high, data[at] ?? 0);
      }
      expect(high - low).toBeGreaterThan(90);
    }
  });

  it('is the same on every call', () => {
    expect(macroNoiseData(16)).toEqual(macroNoiseData(16));
  });
});
