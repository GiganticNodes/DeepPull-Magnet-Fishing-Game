import { TIERS, TIER_INDICES } from '@deeppull/game-data';
import { TIER_TONES, tierLabel } from '@deeppull/ui';
import { describe, expect, it } from 'vitest';

import { CONFETTI_PIECES, MAX_CONFETTI, SPARKS, tierLook } from './reveal-look.ts';

describe('container reveal look', () => {
  it('takes every tier name from the game data and its tone from the tier tags of the UI', () => {
    const colors = {
      junk: 'gray',
      common: 'white',
      uncommon: 'green',
      rare: 'blue',
      epic: 'purple',
      legendary: 'gold',
    };
    for (const tier of TIER_INDICES) {
      const look = tierLook(tier);
      expect(look.label).toBe(TIERS[tier].name);
      expect(look.tone).toBe(TIER_TONES[tier]);
      // The card's tag writes the same name on its edge, and the game data's color agrees.
      expect(tierLabel(look.tone)).toBe(TIERS[tier].name);
      expect(colors[look.tone]).toBe(TIERS[tier].color);
    }
    expect(() => tierLook(6 as never)).toThrow(RangeError);
  });

  it('scales the light and the confetti with the tier, with an extra beat for Legendary only', () => {
    const looks = TIER_INDICES.map(tierLook);
    for (let index = 1; index < looks.length; index += 1) {
      expect(looks[index]?.rays).toBeGreaterThan(looks[index - 1]?.rays ?? Infinity);
      expect(looks[index]?.confetti).toBeGreaterThan(looks[index - 1]?.confetti ?? Infinity);
    }
    expect(looks.map((look) => look.encore)).toEqual([false, false, false, false, false, true]);
    expect(tierLook(5).confetti).toBe(MAX_CONFETTI);
  });

  it('lays the confetti out once, the same every time, in an upward fan', () => {
    expect(CONFETTI_PIECES).toHaveLength(MAX_CONFETTI);
    for (const piece of CONFETTI_PIECES) {
      expect(Math.abs(piece.angle)).toBeLessThanOrEqual(108);
      expect(piece.distance).toBeGreaterThanOrEqual(140);
      expect(piece.distance).toBeLessThanOrEqual(310);
      expect(piece.size).toBeGreaterThanOrEqual(6);
      expect(piece.delay).toBeGreaterThanOrEqual(0);
    }
    // The few pieces of a Junk burst still go both ways.
    const junk = CONFETTI_PIECES.slice(0, tierLook(0).confetti);
    expect(junk.some((piece) => piece.angle < -20)).toBe(true);
    expect(junk.some((piece) => piece.angle > 20)).toBe(true);
    expect(SPARKS).toHaveLength(10);
  });
});
