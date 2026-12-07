import { describe, expect, it } from 'vitest';

import type { AimLimits } from './aim.ts';
import {
  AIM_POINTER_TURN,
  AIM_TURN_RATE,
  restingControls,
  stepControls,
  throwPressed,
  type ControlInput,
} from './controls.ts';
import { ThrowGate } from './spot-throw.ts';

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
    expect(away.thrown).toBeUndefined();
  });
});

describe('throwing', () => {
  it('throws onto the marker on the press itself, with nothing to hold', () => {
    const press = stepControls(START, input({ throwHeld: true }), LIMITS, true);
    expect(press.thrown).toEqual(START.aim);
    expect(press.state.held).toBe(true);
    // Held on, or let go: no second throw.
    const holding = stepControls(press.state, input({ throwHeld: true, dt: 2 }), LIMITS, true);
    expect(holding.thrown).toBeUndefined();
    const released = stepControls(holding.state, input(), LIMITS, true);
    expect(released.thrown).toBeUndefined();
    expect(released.state.held).toBe(false);
    // The next press throws again.
    expect(stepControls(released.state, input({ throwHeld: true }), LIMITS, true).thrown).toEqual(
      START.aim,
    );
  });

  it('throws where the marker is this frame, at any distance', () => {
    const far = stepControls(START, input({ throwHeld: true, axes: { x: 0, y: 1 } }), LIMITS, true);
    expect(far.thrown).toEqual(far.state.aim);
    expect(far.thrown?.distance).toBeGreaterThan(12);
    const near = restingControls({ heading: 0.4, distance: LIMITS.minDistance });
    expect(stepControls(near, input({ throwHeld: true }), LIMITS, true).thrown).toEqual(near.aim);
  });

  it('never throws a press that began while the magnet was away', () => {
    // A tug of the pull rhythm held down past the end of the cast.
    const away = stepControls(START, input({ throwHeld: true }), LIMITS, false);
    expect(away.thrown).toBeUndefined();
    expect(away.state.held).toBe(true);
    const back = stepControls(away.state, input({ throwHeld: true }), LIMITS, true);
    expect(back.thrown).toBeUndefined();
    const again = stepControls(
      stepControls(back.state, input(), LIMITS, true).state,
      input({ throwHeld: true }),
      LIMITS,
      true,
    );
    expect(again.thrown).toEqual(START.aim);
  });

  it('never throws with the press that started fishing, only with the next one', () => {
    // The press that started fishing is still down when the controls first read it.
    const gate = new ThrowGate(true);
    let state = START;
    for (const down of [true, true, false, false]) {
      const step = stepControls(state, input({ throwHeld: gate.pass(down) }), LIMITS, true);
      expect(step.thrown).toBeUndefined();
      state = step.state;
    }
    const next = stepControls(state, input({ throwHeld: gate.pass(true) }), LIMITS, true);
    expect(next.thrown).toEqual(START.aim);
  });

  it('names a press only when the button goes down', () => {
    expect(throwPressed(START, input({ throwHeld: true }))).toBe(true);
    expect(throwPressed({ ...START, held: true }, input({ throwHeld: true }))).toBe(false);
    expect(throwPressed(START, input())).toBe(false);
  });
});
