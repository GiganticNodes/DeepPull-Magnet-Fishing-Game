import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  PAD_ACTIONS,
  PAD_HOLDS,
  STICK_DEADZONE,
  padHolds,
  padMove,
  padPresses,
  pollPads,
  pressedActions,
  startGamepadPolling,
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
  it('map A, B, X, Y, View, and the left bumper to interact, close, inventory, map, journal, and magnet', () => {
    expect([...PAD_ACTIONS.entries()]).toEqual([
      [0, 'interact'],
      [1, 'close'],
      [2, 'inventory'],
      [3, 'map'],
      [8, 'journal'],
      [4, 'magnet'],
    ]);
  });

  it('holds the fishing throw while the right bumper is down', () => {
    expect(PAD_HOLDS.get(5)).toBe('throw');
    expect([...padHolds(pad([0, 0], { 5: 1 }))]).toEqual(['throw']);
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
    const sink = { move: vi.fn(), press: vi.fn(), hold: vi.fn() };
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
    expect(sink.hold).not.toHaveBeenCalled();
  });

  it('holds run while the left stick is pressed in on any pad, reported once per change', () => {
    expect(PAD_HOLDS.get(10)).toBe('run');
    expect([...padHolds(pad([0, 0], { 10: 1 }))]).toEqual(['run']);
    expect(padHolds(pad()).size).toBe(0);

    const sink = { move: vi.fn(), press: vi.fn(), hold: vi.fn() };
    const down = pollPads([pad([0, -1], { 10: 1 })], new Map(), { x: 0, y: 0 }, sink);
    expect(sink.hold).toHaveBeenCalledExactlyOnceWith('run', true);
    expect(sink.press).not.toHaveBeenCalled();

    sink.hold.mockClear();
    const still = pollPads(
      [pad([0, -1], { 10: 1 }), pad([0, 0], { 10: 1 })],
      down.presses,
      down.move,
      sink,
      down.holds,
    );
    expect(sink.hold).not.toHaveBeenCalled();

    pollPads([pad([0, -1])], still.presses, still.move, sink, still.holds);
    expect(sink.hold).toHaveBeenCalledExactlyOnceWith('run', false);
  });
});

describe('gamepad polling', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  /** Runs animation frames by hand, so each poll happens when the test says. */
  function manualFrames(): { next: () => void } {
    let queued: FrameRequestCallback | undefined;
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation((callback) => {
      queued = callback;
      return 1;
    });
    vi.spyOn(window, 'cancelAnimationFrame').mockImplementation(() => {
      queued = undefined;
    });
    return {
      next: () => {
        const callback = queued;
        queued = undefined;
        callback?.(0);
      },
    };
  }

  it('drops the stick and the holds of an unplugged pad at once', () => {
    const frames = manualFrames();
    let pads: (PadState | null)[] = [pad([0, -1], { 10: 1 })];
    const sink = { move: vi.fn(), press: vi.fn(), hold: vi.fn() };
    const polling = startGamepadPolling(sink, () => pads);
    frames.next();
    expect(sink.move).toHaveBeenLastCalledWith({ x: 0, y: 1 });
    expect(sink.hold).toHaveBeenLastCalledWith('run', true);

    // Unplugged: the event comes before the browser drops the pad from its list.
    sink.move.mockClear();
    sink.hold.mockClear();
    const gone = new Event('gamepaddisconnected');
    Object.defineProperty(gone, 'gamepad', { value: { index: 0 } });
    pads = [{ ...pad([0, -1], { 10: 1 }), connected: false }];
    window.dispatchEvent(gone);
    expect(sink.move).toHaveBeenCalledExactlyOnceWith({ x: 0, y: 0 });
    expect(sink.hold).toHaveBeenCalledExactlyOnceWith('run', false);

    // A pad the browser still lists as disconnected moves nothing.
    sink.move.mockClear();
    frames.next();
    expect(sink.move).not.toHaveBeenCalled();
    polling.stop();
  });

  it('reports a pad that is still pushed again after a resync, without pressing again', () => {
    const frames = manualFrames();
    const pads = [pad([0.9, 0], { 0: 1 })];
    const sink = { move: vi.fn(), press: vi.fn(), hold: vi.fn() };
    const polling = startGamepadPolling(sink, () => pads);
    frames.next();
    expect(sink.press).toHaveBeenCalledExactlyOnceWith('interact');
    sink.move.mockClear();
    frames.next();
    expect(sink.move).not.toHaveBeenCalled();
    // The game released all input (the window lost focus): the next poll reports the stick.
    polling.resync();
    frames.next();
    expect(sink.move).toHaveBeenCalledTimes(1);
    expect(sink.press).toHaveBeenCalledTimes(1);
    polling.stop();
  });

  it('keeps a resting or worn stick still inside the deadzone', () => {
    const sink = { move: vi.fn(), press: vi.fn(), hold: vi.fn() };
    pollPads([pad([0.12, -0.1, 0.9, 0.9])], new Map(), { x: 0, y: 0 }, sink);
    expect(sink.move).not.toHaveBeenCalled();
    expect(padMove(pad([STICK_DEADZONE * 0.7, STICK_DEADZONE * 0.7]))).toEqual({ x: 0, y: 0 });
  });
});
