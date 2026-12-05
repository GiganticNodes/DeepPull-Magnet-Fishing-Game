import { describe, expect, it } from 'vitest';

import { characterSolid } from '../../systems/collision/solid-placement.ts';
import { FIGURE_HEIGHT_METERS } from './figure.ts';
import { CHARACTER_LOOKS, KID_HEIGHT_METERS, ROSTER } from './roster.ts';

describe('the size of the characters', () => {
  it('makes the kid a child of ten to twelve, not a toddler', () => {
    expect(KID_HEIGHT_METERS).toBeGreaterThanOrEqual(1.4);
    expect(KID_HEIGHT_METERS).toBeLessThanOrEqual(1.45);
    // The placeholder figure stands as tall as the model.
    const scale = CHARACTER_LOOKS.kid.scale ?? 1;
    expect(FIGURE_HEIGHT_METERS * scale).toBeCloseTo(KID_HEIGHT_METERS, 6);
  });

  it("gives the kid's capsule the kid's height, shorter than every adult's", () => {
    const top = (scale: number) => {
      const solid = characterSolid(0, 0, 0, scale);
      if (solid.kind !== 'capsule') throw new Error(solid.kind);
      return solid.y + solid.halfHeight + solid.radius;
    };
    const kid = top(CHARACTER_LOOKS.kid.scale ?? 1);
    expect(kid).toBeGreaterThan(1.3);
    expect(kid).toBeLessThanOrEqual(KID_HEIGHT_METERS);
    for (const id of ROSTER.filter((other) => other !== 'kid')) {
      expect(CHARACTER_LOOKS[id].scale ?? 1, id).toBe(1);
      expect(top(1), id).toBeGreaterThan(kid + 0.25);
    }
  });
});
