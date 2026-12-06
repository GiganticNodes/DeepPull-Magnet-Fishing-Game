import { describe, expect, it } from 'vitest';

import { RAIN_LEVEL_STRENGTH } from '../weather/rain-intensity.ts';
import { DIRECTION_CHANGE_SPEED } from './handling.ts';
import {
  BRAKE_LENS,
  HEAD_LENS,
  LAMP_OFF_SECONDS,
  LAMP_ON_SECONDS,
  TAIL_LENS,
  braking,
  createVehicleLightState,
  headlampDemand,
  headlampsWanted,
  lensGlow,
  lensPair,
  nextGear,
  rampLevel,
  stepVehicleLights,
  type LightConditions,
  type LightInput,
} from './vehicle-lights.ts';

const DAY: LightConditions = { dark: 0, rain: 0, fog: 0 };
const NIGHT: LightConditions = { dark: 1, rain: 0, fog: 0 };
const NONE = { x: 0, y: 0 };
const FORWARD = { x: 0, y: 1 };
const BACK = { x: 0, y: -1 };

/** Runs the lamps for `seconds` at 60 frames a second and returns the state. */
function run(
  input: LightInput,
  conditions: LightConditions,
  seconds = 1,
  state = createVehicleLightState(),
) {
  for (let frame = 0; frame < Math.round(seconds * 60); frame += 1) {
    stepVehicleLights(state, input, conditions, 1 / 60);
  }
  return state;
}

describe('headlamps', () => {
  it('follow the dark from dusk to dawn', () => {
    expect(headlampDemand(DAY)).toBe(0);
    expect(headlampDemand(NIGHT)).toBe(1);
    expect(headlampDemand({ ...DAY, dark: 0.6 })).toBeCloseTo(0.6);
  });

  it('come on in heavy rain and thick fog, not in a drizzle or a shower', () => {
    expect(headlampDemand({ ...DAY, rain: RAIN_LEVEL_STRENGTH.drizzle })).toBe(0);
    expect(headlampDemand({ ...DAY, rain: RAIN_LEVEL_STRENGTH.rain })).toBe(0);
    expect(headlampDemand({ ...DAY, rain: RAIN_LEVEL_STRENGTH.heavy })).toBe(1);
    expect(headlampDemand({ ...DAY, fog: 0.2 })).toBe(0);
    expect(headlampDemand({ ...DAY, fog: 0.8 })).toBe(1);
  });

  it('switch with hysteresis, so a demand hovering at the edge never flickers', () => {
    expect(headlampsWanted(false, 0.45)).toBe(false);
    expect(headlampsWanted(false, 0.5)).toBe(true);
    expect(headlampsWanted(true, 0.45)).toBe(true);
    expect(headlampsWanted(true, 0.31)).toBe(true);
    expect(headlampsWanted(true, 0.29)).toBe(false);
  });

  it('light at night with the engine running, with the dim tail lamps', () => {
    const state = run({ engine: true, pedals: FORWARD, speed: 10 }, NIGHT);
    expect(state.levels.head).toBe(1);
    expect(state.levels.brake).toBe(0);
    const glow = lensGlow(state.levels);
    expect(glow.head).toBe(HEAD_LENS);
    expect(glow.tail).toBe(TAIL_LENS);
    expect(glow.reverse).toBe(0);
  });

  it('stay off by day', () => {
    const state = run({ engine: true, pedals: FORWARD, speed: 10 }, DAY);
    expect(state.levels.head).toBe(0);
    expect(lensGlow(state.levels).tail).toBe(0);
  });

  it('warm up and fade over a fraction of a second, without a jump', () => {
    const state = createVehicleLightState();
    const input: LightInput = { engine: true, pedals: FORWARD, speed: 10 };
    stepVehicleLights(state, input, NIGHT, 1 / 60);
    expect(state.levels.head).toBeGreaterThan(0);
    expect(state.levels.head).toBeLessThan(0.1);
    run(input, NIGHT, LAMP_ON_SECONDS.head, state);
    expect(state.levels.head).toBe(1);
    stepVehicleLights(state, input, DAY, 1 / 60);
    expect(state.levels.head).toBeGreaterThan(0.9);
    run(input, DAY, LAMP_OFF_SECONDS.head + 0.05, state);
    expect(state.levels.head).toBe(0);
  });
});

describe('brake lamps', () => {
  it('light while S brakes a vehicle rolling forward, by day too', () => {
    expect(braking(BACK, 8)).toBe(true);
    const state = run({ engine: true, pedals: BACK, speed: 8 }, DAY, 0.2);
    expect(state.levels.brake).toBe(1);
    expect(lensGlow(state.levels).tail).toBe(BRAKE_LENS);
  });

  it('light while W brakes a vehicle rolling backward', () => {
    expect(braking(FORWARD, -3)).toBe(true);
  });

  it('stay dark while driving on, coasting, or reversing', () => {
    expect(braking(FORWARD, 8)).toBe(false);
    expect(braking(NONE, 8)).toBe(false);
    expect(braking(BACK, -2)).toBe(false);
    expect(braking(BACK, DIRECTION_CHANGE_SPEED - 0.1)).toBe(false);
  });

  it('light while the vehicle stands held with nothing pressed, as a foot on the pedal', () => {
    expect(braking(NONE, 0)).toBe(true);
    expect(braking(NONE, 0.3)).toBe(true);
  });

  it('read no pedals while the vehicle drives itself', () => {
    expect(braking(undefined, 0)).toBe(false);
  });

  it('are brighter than the tail lamps at night', () => {
    const state = run({ engine: true, pedals: BACK, speed: 8 }, NIGHT);
    expect(lensGlow(state.levels).tail).toBe(BRAKE_LENS);
    expect(BRAKE_LENS).toBeGreaterThan(TAIL_LENS * 3);
  });
});

describe('reverse lamps', () => {
  it('engage reverse once S is held at a stop, and stay lit while backing', () => {
    expect(nextGear('drive', BACK, 3)).toBe('drive');
    expect(nextGear('drive', BACK, 0.2)).toBe('reverse');
    expect(nextGear('reverse', BACK, -2)).toBe('reverse');
    expect(nextGear('reverse', NONE, -2)).toBe('reverse');
    const state = run({ engine: true, pedals: BACK, speed: -2 }, DAY, 0.3);
    expect(state.gear).toBe('reverse');
    expect(state.levels.reverse).toBe(1);
    expect(state.levels.brake).toBe(0);
  });

  it('go out when W takes the vehicle forward again', () => {
    expect(nextGear('reverse', FORWARD, -2)).toBe('reverse');
    expect(nextGear('reverse', FORWARD, -0.3)).toBe('drive');
    const state = run({ engine: true, pedals: BACK, speed: -2 }, DAY, 0.3);
    run({ engine: true, pedals: FORWARD, speed: 0 }, DAY, 0.5, state);
    expect(state.gear).toBe('drive');
    expect(state.levels.reverse).toBe(0);
  });

  it('stay dark while the vehicle rolls back with the gearbox in drive', () => {
    const state = run({ engine: true, pedals: NONE, speed: -1.5 }, DAY, 0.3);
    expect(state.levels.reverse).toBe(0);
  });
});

describe('nobody at the wheel', () => {
  it('turns every lamp off, at night as well', () => {
    const state = run({ engine: true, pedals: BACK, speed: 0 }, NIGHT);
    expect(state.levels.head).toBe(1);
    expect(state.levels.reverse).toBe(1);
    run({ engine: false, pedals: undefined, speed: 0 }, NIGHT, 1, state);
    expect(state.levels).toEqual({ head: 0, brake: 0, reverse: 0 });
    expect(state.gear).toBe('drive');
  });
});

describe('rampLevel', () => {
  it('ramps up and down in the given seconds and never overshoots', () => {
    expect(rampLevel(0, 1, 0.1, 0.2, 0.4)).toBeCloseTo(0.5);
    expect(rampLevel(0.9, 1, 0.5, 0.2, 0.4)).toBe(1);
    expect(rampLevel(1, 0, 0.1, 0.2, 0.4)).toBeCloseTo(0.75);
    expect(rampLevel(0.1, 0, 1, 0.2, 0.4)).toBe(0);
  });
});

describe('lensPair', () => {
  it('finds the left and right lens of a lamp node, at the face it shines from', () => {
    // Two boxes 0.2 m wide at x = +-0.6, from z 1.8 to 1.85 (the front of a car).
    const positions = [
      0.5, 0.6, 1.8, 0.7, 0.8, 1.85, 0.5, 0.8, 1.85, 0.7, 0.6, 1.8, -0.5, 0.6, 1.8, -0.7, 0.8, 1.85,
    ];
    const lenses = lensPair(positions, 1);
    expect(lenses).toHaveLength(2);
    const [left, right] = lenses;
    expect(left?.x).toBeCloseTo(0.6);
    expect(left?.y).toBeCloseTo(0.7);
    expect(left?.z).toBeCloseTo(1.85);
    expect(left?.halfWidth).toBeCloseTo(0.1);
    expect(right?.x).toBeCloseTo(-0.6);
    expect(lensPair(positions, -1)[0]?.z).toBeCloseTo(1.8);
  });

  it('leaves out a side without a lens', () => {
    expect(lensPair([0.5, 0.6, -1.8, 0.7, 0.8, -1.8], -1)).toHaveLength(1);
    expect(lensPair([], 1)).toHaveLength(0);
  });
});

describe('lamps that follow the vehicle step (drive-intent.ts)', () => {
  it('keep the reverse lamps dark while S brakes, and light them once the gearbox reverses', () => {
    // S at speed: the keys alone would read braking; the step says the gear is still drive.
    const braking = run(
      { engine: true, pedals: BACK, speed: 0.5, gear: 'drive', braking: true },
      DAY,
      0.5,
    );
    expect(braking.levels.brake).toBe(1);
    expect(braking.levels.reverse).toBe(0);
    // Without the step's gear the old rule engages reverse under the change speed at once.
    expect(run({ engine: true, pedals: BACK, speed: 0.5 }, DAY, 0.5).levels.reverse).toBe(1);
    const reversing = run(
      { engine: true, pedals: BACK, speed: -2, gear: 'reverse', braking: false },
      DAY,
      0.5,
    );
    expect(reversing.levels.reverse).toBe(1);
    expect(reversing.levels.brake).toBe(0);
  });

  it('go dark with the engine off whatever the step said', () => {
    const state = run(
      { engine: false, pedals: BACK, speed: -2, gear: 'reverse', braking: true },
      DAY,
    );
    expect(state.gear).toBe('drive');
    expect(state.levels.brake).toBe(0);
    expect(state.levels.reverse).toBe(0);
  });
});
