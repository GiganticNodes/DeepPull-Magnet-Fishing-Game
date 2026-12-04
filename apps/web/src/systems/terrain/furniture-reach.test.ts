import { describe, expect, it } from 'vitest';

import { QUALITY_PRESETS, shadowCastDistance } from '../quality.ts';
import {
  FURNITURE_REFILL_METERS,
  FurnitureRefill,
  furnitureReach,
  withinReach,
} from './furniture-reach.ts';

describe('furniture reach', () => {
  it('fills fences to their fade, lamps to the fog and shadows to the shadow map', () => {
    const medium = QUALITY_PRESETS.medium;
    const reach = furnitureReach(medium);
    expect(reach.fences).toBe(medium.lodDistances[1] + FURNITURE_REFILL_METERS);
    expect(reach.lamps).toBe(medium.loadRadius + FURNITURE_REFILL_METERS);
    expect(reach.cast).toBe(shadowCastDistance(medium) + FURNITURE_REFILL_METERS);
    expect(reach.cast).toBeLessThan(reach.fences);
  });

  it('casts nothing on a preset without shadows', () => {
    expect(furnitureReach(QUALITY_PRESETS.low).cast).toBe(0);
  });

  it('measures on the ground', () => {
    expect(withinReach(3, 4, 0, 0, 5)).toBe(true);
    expect(withinReach(3, 4.1, 0, 0, 5)).toBe(false);
  });
});

describe('FurnitureRefill', () => {
  it('fills first, after a move of the refill distance, and on a new preset', () => {
    const refill = new FurnitureRefill();
    expect(refill.due(0, 0, 'medium')).toBe(true);
    expect(refill.due(FURNITURE_REFILL_METERS - 1, 0, 'medium')).toBe(false);
    expect(refill.due(FURNITURE_REFILL_METERS + 1, 0, 'medium')).toBe(true);
    expect(refill.due(FURNITURE_REFILL_METERS + 1, 0, 'medium')).toBe(false);
    expect(refill.due(FURNITURE_REFILL_METERS + 1, 0, 'high')).toBe(true);
  });
});
