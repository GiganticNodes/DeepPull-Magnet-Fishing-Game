import { describe, expect, it, vi } from 'vitest';

import {
  PAD_ACTIONS,
  STICK_DEADZONE,
  padMove,
  padPresses,
  pollPads,
  pressedActions,
  stickAxes,
  type PadState,
} from './gamepad.ts';

/** A standard pad at rest with 17 buttons, changed by `buttons` (index to value). */
function pad(
  axes: readonly number[] = [0, 0, 0, 0],
  buttons: Record<number, number> = {},
): PadState {
  return {
    axes,
    buttons: Array.from({ length: 17 }, (_, index) => {
      const value = buttons[index] ?? 0;
      return { pressed: value > 0.5, value };
    }),
  };
}

describe('gamepad sticks', () => {
  it('ignores a stick resting inside the deadzone', () => {
    expect(stickAxes(0.1, -0.1)).toEqual({ x: 0, y: 0 });
    expect(stickAxes(STICK_DEADZONE, 0)).toEqual({ x: 0, y: 0 });
  });

  it('rescales the travel past the deadzone to the full range', () => {
    const full = stickAxes(1, 0);
    expect(full.x).toBeCloseTo(1);
    const half = stickAxes(STICK_DEADZONE + (1 - STICK_DEADZONE) / 2, 0);
    expect(half.x).toBeCloseTo(0.5);
    // A diagonal keeps its direction and never exceeds full speed.
    const diagonal = stickAxes(1, 1);
    expect(Math.hypot(diagonal.x, diagonal.y)).toBeCloseTo(1);
    expect(diagonal.x).toBeCloseTo(diagonal.y);
  });

  it('drives forward with the stick up or the right trigger, back with the left trigger', () => {
    // A stick reports up as negative.
    expect(padMove(pad([0, -1])).y).toBeCloseTo(1);
    expect(padMove(pad([0, 0], { 7: 0.6 })).y).toBeCloseTo(0.6);
    expect(padMove(pad([0, 0], { 6: 1 })).y).toBe(-1);
    expect(padMove(pad([0, 0], { 7: 0.03 })).y).toBe(0);
  });

  it('steers with the d-pad too, and clamps stick plus d-pad plus trigger to full speed', () => {
    expect(padMove(pad([0, 0], { 15: 1 }))).toEqual({ x: 1, y: 0 });
    expect(padMove(pad([0, 0], { 14: 1, 12: 1 }))).toEqual({ x: -1, y: 1 });
    expect(padMove(pad([1, -1], { 7: 1, 15: 1, 12: 1 }))).toEqual({ x: 1, y: 1 });
  });

  it('reads a broken axis as rest', () => {
    expect(padMove({ axes: [Number.NaN, Number.POSITIVE_INFINITY], buttons: [] })).toEqual({
      x: 0,
      y: 0,
    });
  });
});

describe('gamepad buttons', () => {
  it('map A, B, X, Y, and View to interact, close, inventory, map, and journal', () => {
    expect([...PAD_ACTIONS.entries()]).toEqual([
      [0, 'interact'],
      [1, 'close'],
      [2, 'inventory'],
      [3, 'map'],
      [8, 'journal'],
    ]);
  });

  it('fire an action once per press, not while the button stays down', () => {
    const down = padPresses(pad([0, 0], { 0: 1, 3: 1, 5: 1 }));
    expect([...down].sort()).toEqual([0, 3]);
    expect(pressedActions(new Set(), down)).toEqual(['interact', 'map']);
    expect(pressedActions(down, down)).toEqual([]);
    expect(pressedActions(new Set([0]), new Set([0, 1]))).toEqual(['close']);
  });
});

describe('pollPads', () => {
  it('adds the pads, reports new presses per pad, and a movement only when it changed', () => {
    const sink = { move: vi.fn(), press: vi.fn() };
    const first = pollPads(
      [pad([0.5, 0]), null, pad([0, 0], { 7: 1, 2: 1 })],
      new Map(),
      { x: 0, y: 0 },
      sink,
    );
    expect(sink.press).toHaveBeenCalledExactlyOnceWith('inventory');
    expect(sink.move).toHaveBeenCalledTimes(1);
    expect(first.move.y).toBe(1);
    expect(first.move.x).toBeGreaterThan(0);

    sink.move.mockClear();
    sink.press.mockClear();
    pollPads([pad([0.5, 0]), null, pad([0, 0], { 7: 1, 2: 1 })], first.presses, first.move, sink);
    expect(sink.press).not.toHaveBeenCalled();
    expect(sink.move).not.toHaveBeenCalled();
  });
});
