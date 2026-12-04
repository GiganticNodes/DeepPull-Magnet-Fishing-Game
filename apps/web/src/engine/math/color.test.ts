import { describe, expect, it } from 'vitest';

import { linearColor, linearToSrgb, parseHexColor, srgbToLinear } from './color.ts';

describe('colors', () => {
  it('parse #rrggbb and #rgb into 0 to 1 channels', () => {
    expect(parseHexColor('#ff8000')).toEqual([1, 128 / 255, 0]);
    expect(parseHexColor('#FFF')).toEqual([1, 1, 1]);
    expect(() => parseHexColor('red')).toThrow(RangeError);
  });

  it('convert sRGB to linear with the exact transfer curve', () => {
    expect(srgbToLinear(0)).toBe(0);
    expect(srgbToLinear(1)).toBeCloseTo(1, 12);
    expect(srgbToLinear(0.04045)).toBeCloseTo(0.04045 / 12.92, 12);
    expect(srgbToLinear(0.5)).toBeCloseTo(0.214041, 5);
    expect(linearColor('#808080')[0]).toBeCloseTo(0.215861, 5);
  });

  it('turns linear channels back into the sRGB they came from', () => {
    expect(linearToSrgb(0)).toBe(0);
    expect(linearToSrgb(1)).toBeCloseTo(1, 12);
    expect(linearToSrgb(0.002)).toBeCloseTo(0.002 * 12.92, 12);
    for (const value of [0.01, 0.2, 0.5, 0.9]) {
      expect(linearToSrgb(srgbToLinear(value))).toBeCloseTo(value, 12);
    }
  });
});
