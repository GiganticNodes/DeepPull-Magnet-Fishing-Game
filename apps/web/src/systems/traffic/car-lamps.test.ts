import { describe, expect, it } from 'vitest';

import {
  HEADLAMPS_OFF,
  HEADLAMPS_ON,
  headlampDemand,
  lightConditionsInto,
} from '../driving/vehicle-lights.ts';
import { createSkyLook, skyLookAt } from '../time-of-day/sky-look.ts';
import { RAIN_LEVEL_STRENGTH } from '../weather/rain-intensity.ts';
import {
  BRAKE_DAY_GLOW,
  CAR_LAMP_SPREAD,
  HEAD_GLOW,
  POOL_GLOW,
  TAIL_GLOW,
  carLampGlow,
  carLampOffset,
  createCarLampState,
  settleCarLamps,
  stepCarLamps,
  type CarLampGlow,
} from './car-lamps.ts';

const CLEAR = { overcast: 0, rain: 0 };
const CARS = 16;

/** The headlamp demand of the sky at `hour` in a clear sky. */
function demandAt(hour: number, mix = CLEAR, strength = 0): number {
  const look = skyLookAt(hour, mix, createSkyLook(), strength);
  return headlampDemand(lightConditionsInto(look, { dark: 0, rain: 0, fog: 0 }));
}

function glow(dark: number): CarLampGlow {
  return carLampGlow(dark, { head: 0, tail: 0, pool: 0 });
}

describe('carLampOffset', () => {
  it('stays within the spread and keeps the switching points apart', () => {
    const offsets = Array.from({ length: CARS }, (_, index) => carLampOffset(index));
    for (const offset of offsets) {
      expect(Math.abs(offset)).toBeLessThanOrEqual(CAR_LAMP_SPREAD);
      // Off stays under on for every car, and above nothing.
      expect(HEADLAMPS_OFF + offset).toBeGreaterThan(0);
      expect(HEADLAMPS_ON + offset).toBeLessThan(1);
    }
    expect(new Set(offsets.map((offset) => offset.toFixed(4))).size).toBe(CARS);
    // Spread evenly: the cars cover most of the range, with no large empty stretch.
    const sorted = [...offsets].sort((a, b) => a - b);
    expect((sorted.at(-1) ?? 0) - (sorted[0] ?? 0)).toBeGreaterThan(CAR_LAMP_SPREAD * 1.6);
    for (let at = 1; at < sorted.length; at += 1) {
      expect((sorted[at] ?? 0) - (sorted[at - 1] ?? 0)).toBeLessThan(CAR_LAMP_SPREAD * 0.4);
    }
  });

  it('is fixed per car', () => {
    expect(carLampOffset(7)).toBe(carLampOffset(7));
  });
});

describe('stepCarLamps', () => {
  it('switches a street of cars on over several seconds at dusk, not all at once', () => {
    const states = Array.from({ length: CARS }, () => createCarLampState());
    const onAt: (number | undefined)[] = Array.from({ length: CARS }, () => undefined);
    // One game minute is one real second; 30 frames a second from 19:30 to 20:30.
    const delta = 1 / 30;
    for (let hour = 19.5; hour < 20.5; hour += delta / 60) {
      const demand = demandAt(hour);
      states.forEach((state, index) => {
        stepCarLamps(state, demand, carLampOffset(index), delta);
        if (state.wanted && onAt[index] === undefined) onAt[index] = hour;
      });
    }
    const hours = onAt.map((hour) => hour ?? Infinity);
    // Nobody before the sun is low, everybody once it is down.
    expect(Math.min(...hours)).toBeGreaterThan(19.75);
    expect(Math.max(...hours)).toBeLessThan(20.05);
    // Spread over 5 to 20 game minutes (seconds of play).
    const spread = (Math.max(...hours) - Math.min(...hours)) * 60;
    expect(spread).toBeGreaterThan(5);
    expect(spread).toBeLessThan(20);
    expect(states.every((state) => state.level === 1)).toBe(true);
  });

  it('keeps every car dark through a clear morning, also in the morning haze', () => {
    for (const hour of [6.5, 7, 7.5, 7.57, 8, 9, 12, 15, 18.5]) {
      const states = Array.from({ length: CARS }, () => createCarLampState());
      states.forEach((state, index) => {
        for (let frame = 0; frame < 30; frame += 1) {
          stepCarLamps(state, demandAt(hour), carLampOffset(index), 1 / 30);
        }
      });
      expect(states.every((state) => !state.wanted && state.level === 0)).toBe(true);
    }
  });

  it('lights every car in heavy rain by day, not in a drizzle', () => {
    const rain = { overcast: 1, rain: 1 };
    const heavy = demandAt(12, rain, RAIN_LEVEL_STRENGTH.heavy);
    const drizzle = demandAt(12, rain, RAIN_LEVEL_STRENGTH.drizzle);
    for (let index = 0; index < CARS; index += 1) {
      const lit = createCarLampState();
      stepCarLamps(lit, heavy, carLampOffset(index), 1);
      expect(lit.level).toBe(1);
      const dim = createCarLampState();
      stepCarLamps(dim, drizzle, carLampOffset(index), 1);
      expect(dim.level).toBe(0);
    }
  });

  it('does not flicker while the demand hovers at a car switching point', () => {
    const offset = carLampOffset(3);
    const state = createCarLampState();
    stepCarLamps(state, HEADLAMPS_ON + offset + 0.01, offset, 1 / 60);
    expect(state.wanted).toBe(true);
    let flips = 0;
    let was = state.wanted;
    for (let frame = 0; frame < 600; frame += 1) {
      const wobble = HEADLAMPS_ON + offset + Math.sin(frame * 0.7) * 0.12;
      stepCarLamps(state, wobble, offset, 1 / 60);
      if (state.wanted !== was) flips += 1;
      was = state.wanted;
    }
    expect(flips).toBe(0);
  });

  it('warms up and fades out instead of popping', () => {
    const state = createCarLampState();
    stepCarLamps(state, 1, 0, 1 / 60);
    expect(state.level).toBeGreaterThan(0);
    expect(state.level).toBeLessThan(0.2);
    stepCarLamps(state, 1, 0, 1);
    expect(state.level).toBe(1);
    stepCarLamps(state, 0, 0, 1 / 60);
    expect(state.level).toBeGreaterThan(0.9);
  });
});

describe('settleCarLamps', () => {
  it('sets a car coming out straight to the lamps of the hour, without a ramp', () => {
    const state = { wanted: true, level: 1 };
    settleCarLamps(state, demandAt(12), carLampOffset(2));
    expect(state).toEqual({ wanted: false, level: 0 });
    settleCarLamps(state, demandAt(22), carLampOffset(2));
    expect(state).toEqual({ wanted: true, level: 1 });
  });
});

describe('carLampGlow', () => {
  it('draws no road pool by day and fades it in with the dark', () => {
    expect(glow(0).pool).toBe(0);
    expect(glow(0.3).pool).toBe(0);
    expect(glow(1).pool).toBeCloseTo(POOL_GLOW);
    let last = 0;
    for (let dark = 0; dark <= 1.0001; dark += 0.05) {
      const { pool } = glow(dark);
      expect(pool).toBeGreaterThanOrEqual(last);
      last = pool;
    }
    // Where the first cars switch on, the pool is still faint.
    expect(glow(HEADLAMPS_ON).pool).toBeLessThan(POOL_GLOW * 0.25);
  });

  it('keeps a lit lens dim by day and full at night', () => {
    expect(glow(1).head).toBeCloseTo(HEAD_GLOW);
    expect(glow(0).head).toBeGreaterThan(0);
    expect(glow(0).head).toBeLessThan(HEAD_GLOW * 0.4);
  });

  it('keeps brake lamps bright at every hour, independent of the headlamps', () => {
    expect(glow(0).tail).toBe(BRAKE_DAY_GLOW);
    expect(glow(1).tail).toBe(TAIL_GLOW);
    expect(glow(Number.NaN).tail).toBe(BRAKE_DAY_GLOW);
  });
});
