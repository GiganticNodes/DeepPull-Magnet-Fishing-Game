import { describe, expect, it } from 'vitest';

import { WIND_BASE, WIND_GUST, headwindAt, windHeadingAt, windSpeedAt } from './wind.ts';

describe('the breeze on a driven vehicle', () => {
  it('blows between a gentle and a moderate breeze, gusting over seconds', () => {
    const speeds: number[] = [];
    for (let seconds = 0; seconds < 600; seconds += 0.5) speeds.push(windSpeedAt(100, 50, seconds));
    expect(Math.min(...speeds)).toBeGreaterThanOrEqual(WIND_BASE);
    expect(Math.max(...speeds)).toBeLessThanOrEqual(WIND_BASE + WIND_GUST);
    expect(Math.max(...speeds) - Math.min(...speeds)).toBeGreaterThan(WIND_GUST * 0.4);
    // Smooth: half a second later it has not jumped.
    for (let index = 1; index < speeds.length; index += 1) {
      expect(Math.abs((speeds[index] ?? 0) - (speeds[index - 1] ?? 0))).toBeLessThan(1);
    }
  });

  it('meets the nose head on when driving into it and pushes from behind the other way', () => {
    for (const seconds of [0, 37, 250, 900]) {
      const toward = windHeadingAt(seconds);
      const strength = windSpeedAt(0, 0, seconds);
      // Driving the way the wind blows: a tailwind; against it: a headwind of its full strength.
      expect(headwindAt(0, 0, toward, seconds)).toBeCloseTo(-strength, 9);
      expect(headwindAt(0, 0, toward + Math.PI, seconds)).toBeCloseTo(strength, 9);
      expect(Math.abs(headwindAt(0, 0, toward + Math.PI / 2, seconds))).toBeLessThan(1e-9);
    }
  });

  it('changes over time even for a vehicle holding one heading', () => {
    const along: number[] = [];
    for (let seconds = 0; seconds < 120; seconds += 1) {
      along.push(headwindAt(30 * seconds, 0, Math.PI / 2, seconds));
    }
    expect(Math.max(...along) - Math.min(...along)).toBeGreaterThan(1);
    // Pure: the same place and moment give the same wind.
    expect(headwindAt(5, 6, 1, 7)).toBe(headwindAt(5, 6, 1, 7));
  });
});
