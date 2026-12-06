import { describe, expect, it } from 'vitest';

import { MARKER_NIGHT_LEVEL, markerBrightness } from './marker-look.ts';

describe('markerBrightness', () => {
  it('is full by day and the night level at full night', () => {
    expect(markerBrightness(0)).toBe(1);
    expect(markerBrightness(1)).toBeCloseTo(MARKER_NIGHT_LEVEL);
  });

  it('dims smoothly through dusk and never drops below the night level', () => {
    expect(markerBrightness(0.5)).toBeCloseTo((1 + MARKER_NIGHT_LEVEL) / 2);
    expect(markerBrightness(4)).toBeCloseTo(MARKER_NIGHT_LEVEL);
    expect(markerBrightness(-1)).toBe(1);
    expect(markerBrightness(Number.NaN)).toBe(1);
  });

  it('keeps the marker readable at night', () => {
    expect(MARKER_NIGHT_LEVEL).toBeGreaterThan(0.25);
    expect(MARKER_NIGHT_LEVEL).toBeLessThan(0.5);
  });
});
