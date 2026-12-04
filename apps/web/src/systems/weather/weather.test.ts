import { describe, expect, it } from 'vitest';

import {
  WEATHER_BLEND_SECONDS,
  WEATHER_SHARES,
  WEATHER_SLOT_SECONDS,
  isRainingAt,
  slotNoise,
  weatherKindOfMix,
  weatherMixAt,
  weatherOfSlot,
  type WeatherKind,
  type WeatherMix,
} from './weather.ts';

const mix = (): WeatherMix => ({ overcast: 0, rain: 0 });

/** A slot whose weather is `kind` and whose last slot's weather is `before`. */
function findSlots(before: WeatherKind, kind: WeatherKind): number {
  for (let slot = 5_000_000; slot < 5_010_000; slot += 1) {
    if (weatherOfSlot(slot - 1) === before && weatherOfSlot(slot) === kind) return slot;
  }
  throw new Error(`No ${before} slot followed by ${kind}.`);
}

describe('the weather schedule', () => {
  it('draws the same weather for a slot on every call', () => {
    expect(weatherOfSlot(123_456)).toBe(weatherOfSlot(123_456));
    expect(slotNoise(42)).toBe(slotNoise(42));
  });

  it('draws numbers in [0, 1)', () => {
    for (let slot = -50; slot < 5_000; slot += 1) {
      const u = slotNoise(slot);
      expect(u).toBeGreaterThanOrEqual(0);
      expect(u).toBeLessThan(1);
    }
  });

  it('shares the slots between clear, overcast, and rain as set', () => {
    const counts: Record<WeatherKind, number> = { clear: 0, overcast: 0, rain: 0 };
    const total = 20_000;
    for (let slot = 4_000_000; slot < 4_000_000 + total; slot += 1) {
      counts[weatherOfSlot(slot)] += 1;
    }
    for (const kind of ['clear', 'overcast', 'rain'] as const) {
      expect(counts[kind] / total).toBeCloseTo(WEATHER_SHARES[kind], 1);
    }
  });

  it('holds a slot for six in game hours', () => {
    expect(WEATHER_SLOT_SECONDS).toBe(360);
  });

  it('eases a new slot in from the last one, then holds it', () => {
    const slot = findSlots('clear', 'rain');
    const start = slot * WEATHER_SLOT_SECONDS;
    expect(weatherMixAt(start, mix())).toEqual({ overcast: 0, rain: 0 });
    const halfway = weatherMixAt(start + WEATHER_BLEND_SECONDS / 2, mix());
    expect(halfway.rain).toBeCloseTo(0.5);
    expect(weatherMixAt(start + WEATHER_BLEND_SECONDS, mix())).toEqual({ overcast: 1, rain: 1 });
    expect(weatherMixAt(start + WEATHER_SLOT_SECONDS - 1, mix())).toEqual({
      overcast: 1,
      rain: 1,
    });
  });

  it('never rains from a clear sky', () => {
    for (let second = 0; second < WEATHER_SLOT_SECONDS * 400; second += 7) {
      const at = weatherMixAt(1_800_000_000 + second, mix());
      expect(at.rain).toBeLessThanOrEqual(at.overcast + 1e-9);
    }
  });

  it('counts rain for the badge from the middle of the blend in', () => {
    const slot = findSlots('overcast', 'rain');
    const start = slot * WEATHER_SLOT_SECONDS;
    expect(isRainingAt(start + 5)).toBe(false);
    expect(isRainingAt(start + WEATHER_BLEND_SECONDS / 2)).toBe(true);
    expect(isRainingAt(start + 200)).toBe(true);
    const dry = findSlots('rain', 'clear') * WEATHER_SLOT_SECONDS;
    expect(isRainingAt(dry + WEATHER_BLEND_SECONDS)).toBe(false);
  });

  it('names the weather that dominates a mix', () => {
    expect(weatherKindOfMix({ overcast: 0.2, rain: 0 })).toBe('clear');
    expect(weatherKindOfMix({ overcast: 0.8, rain: 0.2 })).toBe('overcast');
    expect(weatherKindOfMix({ overcast: 1, rain: 0.9 })).toBe('rain');
  });
});
