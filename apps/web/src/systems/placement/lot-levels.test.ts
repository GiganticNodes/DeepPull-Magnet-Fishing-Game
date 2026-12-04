import { describe, expect, it } from 'vitest';

import { OWN_SHADOW_METERS } from '../../assets/shadow-proxy.ts';
import { QUALITY_PRESETS, shadowCastDistance } from '../quality.ts';
import { lotLevelAt, lotLevelBounds, lotShadowLevel } from './lot-levels.ts';

const medium = QUALITY_PRESETS.medium;
const cast = shadowCastDistance(medium);

describe('lot shadows', () => {
  it('casts a near building from the level it shows and a farther one from the next', () => {
    expect(lotShadowLevel('building', 0, 3, OWN_SHADOW_METERS - 1, cast)).toBe(0);
    expect(lotShadowLevel('building', 0, 3, OWN_SHADOW_METERS + 1, cast)).toBe(1);
    expect(lotShadowLevel('building', 1, 3, 30, cast)).toBe(2);
  });

  it('keeps the coarsest level a model has', () => {
    expect(lotShadowLevel('tree', 1, 2, 30, cast)).toBe(1);
    expect(lotShadowLevel('building', 2, 3, 30, cast)).toBe(-1);
  });

  it('casts nothing beyond the reach of the shadow map or from levels that never cast', () => {
    expect(lotShadowLevel('tree', 1, 2, cast + 1, cast)).toBe(-1);
    expect(lotShadowLevel('building', 0, 3, 5, 0)).toBe(-1);
    expect(lotShadowLevel('prop', 1, 2, 20, cast)).toBe(-1);
    expect(lotShadowLevel('building', -1, 3, 5, cast)).toBe(-1);
  });

  it('gives every building in the shadow reach a shadow on medium', () => {
    const bounds = lotLevelBounds('building', medium, 3);
    for (let distance = 0; distance <= cast; distance += 1) {
      const level = lotLevelAt(distance, bounds);
      expect(lotShadowLevel('building', level, 3, distance, cast)).toBeGreaterThanOrEqual(0);
    }
  });
});
