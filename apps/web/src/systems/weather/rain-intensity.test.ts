import { describe, expect, it } from 'vitest';

import {
  DRY_SECONDS,
  RAIN_LEVELS,
  RAIN_LEVEL_SHARES,
  RAIN_LEVEL_STRENGTH,
  SOAK_SECONDS,
  rainLevelOfSlot,
  rainStrengthAt,
  slotRainStrength,
  stepWetness,
  strengthOfLevel,
} from './rain-intensity.ts';
import {
  WEATHER_BLEND_SECONDS,
  WEATHER_SLOT_SECONDS,
  isRainingAt,
  weatherMixAt,
  weatherOfSlot,
} from './weather.ts';

const SLOTS = 20_000;

describe('the level of rain', () => {
  it('is the same for a slot on every call', () => {
    for (let slot = 0; slot < 200; slot += 1) {
      expect(rainLevelOfSlot(slot)).toBe(rainLevelOfSlot(slot));
    }
  });

  it('comes in about the shares it is drawn with', () => {
    const counts = { drizzle: 0, rain: 0, heavy: 0 };
    for (let slot = 0; slot < SLOTS; slot += 1) counts[rainLevelOfSlot(slot)] += 1;
    for (const level of RAIN_LEVELS) {
      expect(counts[level] / SLOTS).toBeCloseTo(RAIN_LEVEL_SHARES[level], 1);
    }
  });

  it('is drawn apart from the weather kind: every kind of rain falls', () => {
    const seen = new Set<string>();
    for (let slot = 0; slot < SLOTS; slot += 1) {
      if (weatherOfSlot(slot) === 'rain') seen.add(rainLevelOfSlot(slot));
    }
    expect([...seen].sort()).toEqual(['drizzle', 'heavy', 'rain']);
  });

  it('grows from a drizzle to a heavy rain', () => {
    expect(RAIN_LEVEL_STRENGTH.drizzle).toBeLessThan(RAIN_LEVEL_STRENGTH.rain);
    expect(RAIN_LEVEL_STRENGTH.rain).toBeLessThan(RAIN_LEVEL_STRENGTH.heavy);
    expect(strengthOfLevel('heavy')).toBe(1);
  });
});

describe('the rain strength over time', () => {
  it('never changes which slots rain: strength only where the weather says rain', () => {
    for (let slot = 1; slot < 2_000; slot += 1) {
      // The middle of a slot, past its blend.
      const seconds = slot * WEATHER_SLOT_SECONDS + WEATHER_BLEND_SECONDS + 30;
      const strength = rainStrengthAt(seconds);
      const raining = weatherOfSlot(slot) === 'rain';
      expect(strength > 0).toBe(raining);
      expect(isRainingAt(seconds)).toBe(raining);
      expect(strength).toBeCloseTo(slotRainStrength(slot), 12);
    }
  });

  it('starts and stops with the rain share of the weather mix', () => {
    const mix = { overcast: 0, rain: 0 };
    for (let slot = 1; slot < 2_000; slot += 1) {
      const before = weatherOfSlot(slot - 1);
      const after = weatherOfSlot(slot);
      if (before === 'rain' || after !== 'rain') continue;
      // A shower that begins: the strength is the level times the rain share.
      for (const into of [0, 15, 30, 45, 60]) {
        const seconds = slot * WEATHER_SLOT_SECONDS + into;
        weatherMixAt(seconds, mix);
        expect(rainStrengthAt(seconds)).toBeCloseTo(mix.rain * slotRainStrength(slot), 9);
      }
    }
  });

  it('moves without jumps', () => {
    let last = rainStrengthAt(0);
    for (let seconds = 1; seconds < 200 * WEATHER_SLOT_SECONDS; seconds += 1) {
      const now = rainStrengthAt(seconds);
      expect(Math.abs(now - last)).toBeLessThan(0.05);
      last = now;
    }
  });
});

describe('the wetness of the ground', () => {
  it('soaks in a downpour, only dampens in a drizzle, and stays dry without rain', () => {
    let soaked = 0;
    let damp = 0;
    let dry = 0;
    for (let second = 0; second < 300; second += 1) {
      soaked = stepWetness(soaked, 1, 1);
      damp = stepWetness(damp, 0.3, 1);
      dry = stepWetness(dry, 0, 1);
    }
    expect(soaked).toBeGreaterThan(0.99);
    expect(damp).toBeGreaterThan(0.5);
    expect(damp).toBeLessThan(soaked);
    expect(dry).toBe(0);
  });

  it('soaks quickly and dries slowly', () => {
    const wet = stepWetness(0, 1, SOAK_SECONDS);
    expect(wet).toBeGreaterThan(0.6);
    const drying = stepWetness(1, 0, SOAK_SECONDS);
    expect(drying).toBeGreaterThan(0.8);
    expect(stepWetness(1, 0, DRY_SECONDS * 6)).toBeLessThan(0.01);
  });

  it('never leaves 0 to 1 and ignores a negative step', () => {
    expect(stepWetness(0.5, 1, -3)).toBe(0.5);
    expect(stepWetness(2, 1, 1)).toBeLessThanOrEqual(1);
    expect(stepWetness(-1, 0, 1)).toBeGreaterThanOrEqual(0);
  });
});
