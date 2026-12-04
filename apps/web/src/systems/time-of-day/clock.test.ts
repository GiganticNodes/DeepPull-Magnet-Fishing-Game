import { describe, expect, it } from 'vitest';

import {
  GAME_DAY_SECONDS,
  NIGHT_ELEVATION_DEGREES,
  NOON_ELEVATION_DEGREES,
  SUNRISE_HOUR,
  SUNSET_HOUR,
  dayPhase,
  formatGameClock,
  gameDayStart,
  gameHourAt,
  isNightAt,
  isNightHour,
  morningFog,
  sunDirectionInto,
  sunElevation,
} from './clock.ts';

describe('the in game clock', () => {
  it('runs one in game day in 24 real minutes: a real second is an in game minute', () => {
    expect(GAME_DAY_SECONDS).toBe(1_440);
    expect(gameHourAt(0)).toBe(0);
    expect(gameHourAt(60)).toBeCloseTo(1);
    expect(gameHourAt(GAME_DAY_SECONDS * 1_000 + 720)).toBeCloseTo(12);
    expect(gameHourAt(-60)).toBeCloseTo(23);
  });

  it('finds the start of the in game day', () => {
    expect(gameDayStart(GAME_DAY_SECONDS * 3 + 100)).toBe(GAME_DAY_SECONDS * 3);
  });

  it('shows the clock to the whole minute, one minute per real second', () => {
    expect(formatGameClock(0)).toBe('00:00');
    expect(formatGameClock(6.5)).toBe('06:30');
    expect(formatGameClock(18 + 47 / 60)).toBe('18:47');
    expect(formatGameClock(23.99)).toBe('23:59');
    expect(formatGameClock(gameHourAt(7 * 60))).toBe('07:00');
    expect(formatGameClock(gameHourAt(7 * 60 + 59.9))).toBe('07:59');
    expect(formatGameClock(25)).toBe('01:00');
  });
});

describe('the sun', () => {
  it('rises at sunrise, stands highest between sunrise and sunset, and sets at sunset', () => {
    expect(sunElevation(SUNRISE_HOUR)).toBeCloseTo(0);
    expect(sunElevation(SUNSET_HOUR)).toBeCloseTo(0);
    expect(sunElevation((SUNRISE_HOUR + SUNSET_HOUR) / 2)).toBeCloseTo(NOON_ELEVATION_DEGREES);
    expect(sunElevation(2)).toBeLessThan(-30);
  });

  it('moves smoothly: no jump between two minutes anywhere in the day', () => {
    for (let minute = 0; minute < 24 * 60; minute += 1) {
      const step = Math.abs(sunElevation((minute + 1) / 60) - sunElevation(minute / 60));
      expect(step).toBeLessThan(0.5);
    }
  });

  it('rises in the east, stands in the south at noon, and sets in the west', () => {
    const direction: [number, number, number] = [0, 0, 0];
    sunDirectionInto(SUNRISE_HOUR + 0.01, direction);
    expect(direction[0]).toBeGreaterThan(0.99);
    sunDirectionInto((SUNRISE_HOUR + SUNSET_HOUR) / 2, direction);
    expect(direction[2]).toBeGreaterThan(0.4);
    expect(direction[1]).toBeGreaterThan(0.8);
    sunDirectionInto(SUNSET_HOUR - 0.01, direction);
    expect(direction[0]).toBeLessThan(-0.99);
    expect(Math.hypot(...direction)).toBeCloseTo(1);
  });
});

describe('night and the parts of the day', () => {
  it('is night when the sun is below the end of civil twilight, about 20:27 to 05:03', () => {
    expect(isNightHour(0)).toBe(true);
    expect(isNightHour(4.9)).toBe(true);
    expect(isNightHour(5.2)).toBe(false);
    expect(isNightHour(12)).toBe(false);
    expect(isNightHour(20.3)).toBe(false);
    expect(isNightHour(20.6)).toBe(true);
    expect(sunElevation(21)).toBeLessThan(NIGHT_ELEVATION_DEGREES);
  });

  it('keeps most of the day light: night is under two fifths of the real time', () => {
    let nights = 0;
    for (let second = 0; second < GAME_DAY_SECONDS; second += 1) if (isNightAt(second)) nights += 1;
    expect(nights / GAME_DAY_SECONDS).toBeGreaterThan(0.3);
    expect(nights / GAME_DAY_SECONDS).toBeLessThan(0.4);
  });

  it('reads night from a chain time the same way for every client', () => {
    const midnight = GAME_DAY_SECONDS * 20_000;
    expect(isNightAt(midnight)).toBe(true);
    expect(isNightAt(midnight + 12 * 60)).toBe(false);
  });

  it('names the parts of the day of PRD 5.3', () => {
    expect(dayPhase(2)).toBe('night');
    expect(dayPhase(6.5)).toBe('dawn');
    expect(dayPhase(12)).toBe('day');
    expect(dayPhase(19)).toBe('golden');
    expect(dayPhase(20.2)).toBe('dusk');
    expect(dayPhase(22)).toBe('night');
  });

  it('lays the morning fog thickest just after sunrise and lifts it by nine', () => {
    expect(morningFog(3)).toBe(0);
    expect(morningFog(6.5)).toBe(1);
    expect(morningFog(8.25)).toBeGreaterThan(0);
    expect(morningFog(9)).toBe(0);
    expect(morningFog(15)).toBe(0);
  });
});
