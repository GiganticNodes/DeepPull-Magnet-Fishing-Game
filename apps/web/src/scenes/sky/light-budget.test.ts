import { describe, expect, it } from 'vitest';

import { QUALITIES } from '../../systems/quality.ts';
import { MAX_LAMP_LIGHTS, NIGHT_LIGHT_BUDGET } from './light-budget.ts';

describe('the light budget of the night', () => {
  it('keeps real street lamp lights and headlamp beams on every preset', () => {
    for (const quality of QUALITIES) {
      expect(NIGHT_LIGHT_BUDGET[quality].lampLights).toBeGreaterThanOrEqual(2);
      expect(NIGHT_LIGHT_BUDGET[quality].headlampBeams).toBe(true);
    }
  });

  it('never gives a cheaper preset more lights, and a step down keeps the lamps nearest', () => {
    for (let index = 1; index < QUALITIES.length; index += 1) {
      const lower = NIGHT_LIGHT_BUDGET[QUALITIES[index - 1] ?? 'low'];
      const higher = NIGHT_LIGHT_BUDGET[QUALITIES[index] ?? 'high'];
      expect(lower.lampLights).toBeLessThanOrEqual(higher.lampLights);
    }
    // The adaptation's step from medium to low changes no light at all.
    expect(NIGHT_LIGHT_BUDGET.low).toEqual(NIGHT_LIGHT_BUDGET.medium);
  });

  it('stays a few real lights (ADR 0003), all made once', () => {
    expect(MAX_LAMP_LIGHTS).toBe(4);
    for (const quality of QUALITIES) {
      const { lampLights, headlampBeams } = NIGHT_LIGHT_BUDGET[quality];
      expect(lampLights).toBeLessThanOrEqual(MAX_LAMP_LIGHTS);
      expect(lampLights + (headlampBeams ? 2 : 0)).toBeLessThanOrEqual(6);
    }
  });
});
