import { describe, expect, it } from 'vitest';

import type { AimLimits } from './aim.ts';
import {
  AIM_POINTER_TURN,
  AIM_TURN_RATE,
  CHARGE_SECONDS,
  FULL_POWER,
  TAP_SECONDS,
  chargePower,
  poweredAim,
  predictedAim,
  restingControls,
  stepControls,
  type ControlInput,
} from './controls.ts';

const LIMITS: AimLimits = { minDistance: 2, maxDistance: 30, middle: 0, swing: 2 };
const START = restingControls({ heading: 0, distance: 12 });

function input(overrides: Partial<ControlInput> = {}): ControlInput {
  return {
    axes: { x: 0, y: 0 },
    pointerDx: 0,
    pointerDy: 0,
    throwHeld: false,
    dt: 0.1,
    ...overrides,
  };
}

describe('aiming', () => {
  it('turns right with D, the stick, or the mouse moved right; left the other way', () => {
    const keys = stepControls(START, input({ axes: { x: 1, y: 0 } }), LIMITS, true);
    expect(keys.state.aim.heading).toBeCloseTo(-AIM_TURN_RATE * 0.1, 9);
    const mouse = stepControls(START, input({ pointerDx: -100 }), LIMITS, true);
    expect(mouse.state.aim.heading).toBeCloseTo(100 * AIM_POINTER_TURN, 9);
  });

  it('moves the marker farther with W or the mouse forward, nearer with S', () => {
    const farther = stepControls(START, input({ axes: { x: 0, y: 1 } }), LIMITS, true);
    expect(farther.state.aim.distance).toBeGreaterThan(12);
    const forward = stepControls(START, input({ pointerDy: -50 }), LIMITS, true);
    expect(forward.state.aim.distance).toBeGreaterThan(12);
    const nearer = stepControls(START, input({ axes: { x: 0, y: -1 } }), LIMITS, true);
    expect(nearer.state.aim.distance).toBeLessThan(12);
  });

  it('keeps the aim inside the range, however far it is pushed', () => {
    let state = START;
    for (let frame = 0; frame < 200; frame += 1) {
      state = stepControls(
        state,
        input({ axes: { x: 1, y: 1 }, pointerDx: 500 }),
        LIMITS,
        true,
      ).state;
    }
    expect(state.aim.heading).toBeCloseTo(-LIMITS.swing, 9);
    expect(state.aim.distance).toBe(LIMITS.maxDistance);
  });

  it('ignores nonsense input and holds still while the magnet is away', () => {
    const broken = stepControls(
      START,
      input({ pointerDx: Number.NaN, axes: { x: Number.POSITIVE_INFINITY, y: 0 }, dt: Number.NaN }),
      LIMITS,
      true,
    );
    expect(broken.state.aim).toEqual(START.aim);
    const away = stepControls(
      START,
      input({ axes: { x: 1, y: 1 }, throwHeld: true }),
      LIMITS,
      false,
    );
    expect(away.state.aim).toEqual(START.aim);
    expect(away.state.charging).toBe(false);
    expect(away.thrown).toBeUndefined();
  });
});

describe('throwing', () => {
  it('winds up while held and throws on release', () => {
    let step = stepControls(START, input({ throwHeld: true }), LIMITS, true);
    expect(step.state.charging).toBe(true);
    expect(step.thrown).toBeUndefined();
    for (let frame = 0; frame < 5; frame += 1) {
      step = stepControls(step.state, input({ throwHeld: true }), LIMITS, true);
    }
    expect(step.state.heldSeconds).toBeCloseTo(0.5, 9);
    const released = stepControls(step.state, input(), LIMITS, true);
    expect(released.thrown).toBeDefined();
    expect(released.state.charging).toBe(false);
    // Half wound: short of the marker.
    expect(released.thrown?.distance ?? 99).toBeLessThan(12);
    expect(released.thrown?.distance ?? 0).toBeGreaterThan(LIMITS.minDistance);
  });

  it('throws a quick tap onto the marker', () => {
    const held = stepControls(START, input({ throwHeld: true, dt: TAP_SECONDS / 2 }), LIMITS, true);
    const tap = stepControls(held.state, input(), LIMITS, true);
    expect(tap.thrown?.distance).toBeCloseTo(12, 9);
  });

  it('lands a full arc on the marker', () => {
    expect(chargePower(CHARGE_SECONDS)).toBe(1);
    expect(chargePower(CHARGE_SECONDS * 3)).toBe(1);
    expect(chargePower(-1)).toBe(0);
    expect(chargePower(Number.NaN)).toBe(0);
    expect(poweredAim(LIMITS, START.aim, FULL_POWER).distance).toBeCloseTo(12, 9);
    expect(poweredAim(LIMITS, START.aim, 0).distance).toBe(LIMITS.minDistance);
  });

  it('predicts where a throw let go now would land', () => {
    expect(predictedAim(LIMITS, START)).toEqual(START.aim);
    const charging = { aim: START.aim, charging: true, heldSeconds: CHARGE_SECONDS / 2 };
    expect(predictedAim(LIMITS, charging).distance).toBeLessThan(12);
  });
});
