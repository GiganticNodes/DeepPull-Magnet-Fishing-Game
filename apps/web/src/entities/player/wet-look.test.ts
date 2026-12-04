import { describe, expect, it } from 'vitest';

import { WET_EDGE_METERS, wetShare } from './wet-look.ts';

describe('the wet line', () => {
  it('darkens below the line, not above it, with a soft edge', () => {
    expect(wetShare(0.2, 1, 1)).toBe(1);
    expect(wetShare(1.5, 1, 1)).toBe(0);
    expect(wetShare(1, 1, 1)).toBeCloseTo(0.5, 9);
    expect(wetShare(1 - WET_EDGE_METERS, 1, 1)).toBe(1);
    expect(wetShare(1 + WET_EDGE_METERS, 1, 1)).toBe(0);
  });

  it('fades as the clothes dry', () => {
    expect(wetShare(0.2, 1, 0.25)).toBe(0.25);
    expect(wetShare(0.2, 1, 0)).toBe(0);
  });
});
