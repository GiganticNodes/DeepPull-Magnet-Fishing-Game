import { afterEach, describe, expect, it, vi } from 'vitest';

import { DEFAULT_BINDINGS } from '../../state/settings-store.ts';
import {
  FISHING_PAD_ACTIONS,
  PAD_ACTIONS,
  PAD_HOLDS,
  padActions,
  padButtonLabel,
  STICK_DEADZONE,
  padHolds,
  padMove,
  padPresses,
  pollPads,
  pressedActions,
  startGamepadPolling,
  stickAxes,
  type PadContext,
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
  it('map A, B, X, Y, Menu, View, and the left bumper to interact, close, inventory, vehicle, map, journal, and fish', () => {
    expect([...PAD_ACTIONS.entries()]).toEqual([
      [0, 'interact'],
      [1, 'close'],
      [2, 'inventory'],
      [3, 'vehicle'],
      [9, 'map'],
      [8, 'journal'],
      [4, 'ready'],
    ]);
  });

  it('change the magnet with the left bumper while fishing, and keep every other button', () => {
    expect([...FISHING_PAD_ACTIONS.entries()]).toEqual([
      [0, 'interact'],
      [1, 'close'],
      [2, 'inventory'],
      [3, 'vehicle'],
      [9, 'map'],
      [8, 'journal'],
      [4, 'magnet'],
    ]);
    expect(padActions('world')).toBe(PAD_ACTIONS);
    expect(padActions('fishing')).toBe(FISHING_PAD_ACTIONS);
  });

  it('fire the fish action from the left bumper in the world and the magnet while fishing', () => {
    const lb = new Set([4]);
    expect(pressedActions(new Set(), lb)).toEqual(['ready']);
    expect(pressedActions(new Set(), lb, 'world')).toEqual(['ready']);
    expect(pressedActions(new Set(), lb, 'fishing')).toEqual(['magnet']);
    // B puts the magnet away while fishing, as Escape does.
    expect(pressedActions(new Set(), new Set([1]), 'fishing')).toEqual(['close']);
  });

  it('name the buttons of the prompts as printed on the pad', () => {
    expect(padButtonLabel('ready')).toBe('LB');
    expect(padButtonLabel('interact')).toBe('A');
    // GTA V's split: A talks and uses, Y gets in and out of the vehicle.
    expect(padButtonLabel('vehicle')).toBe('Y');
    expect(padButtonLabel('map')).toBe('Menu');
    expect(padButtonLabel('close')).toBe('B');
    expect(padButtonLabel('magnet', 'fishing')).toBe('LB');
    expect(padButtonLabel('magnet')).toBeUndefined();
    expect(padButtonLabel('throw')).toBe('RB');
    expect(padButtonLabel('run')).toBe('LS');
    expect(padButtonLabel('debug')).toBeUndefined();
  });

  it('holds the fishing throw while the right bumper is down', () => {
    expect(PAD_HOLDS.get(5)).toBe('throw');
    expect([...padHolds(pad([0, 0], { 5: 1 }))]).toEqual(['throw']);
  });

  it('fire an action once per press, not while the button stays down', () => {
    const down = padPresses(pad([0, 0], { 0: 1, 3: 1, 5: 1 }));
    expect([...down].sort()).toEqual([0, 3]);
    expect(pressedActions(new Set(), down)).toEqual(['interact', 'vehicle']);
    expect(pressedActions(down, down)).toEqual([]);
    expect(pressedActions(new Set([0]), new Set([0, 1]))).toEqual(['close']);
  });
});

describe('gamepad bindings across contexts', () => {
  const contexts: readonly PadContext[] = ['world', 'fishing'];

  it('give each action of a context one button at most, and no button two meanings', () => {
    for (const context of contexts) {
      const actions = [...padActions(context).values()];
      expect(new Set(actions).size).toBe(actions.length);
      // A button that fires an action never also holds one (run, throw).
      for (const index of padActions(context).keys()) expect(PAD_HOLDS.has(index)).toBe(false);
    }
    const holds = [...PAD_HOLDS.values()];
    expect(new Set(holds).size).toBe(holds.length);
  });

  it('leave the sticks, the triggers, and the d-pad to moving, in every context', () => {
    // Triggers 6 and 7 drive, 12 to 15 are the d-pad, 11 is the map's pin button.
    for (const context of contexts) {
      for (const index of [6, 7, 11, 12, 13, 14, 15]) {
        expect(padActions(context).has(index)).toBe(false);
        expect(PAD_HOLDS.has(index)).toBe(false);
      }
    }
  });

  it('can fish in the world, and change the magnet, throw, and leave while fishing', () => {
    expect([...padActions('world').values()]).toContain('ready');
    expect([...padActions('world').values()]).not.toContain('magnet');
    const fishing = [...padActions('fishing').values()];
    expect(fishing).toContain('magnet');
    expect(fishing).toContain('close');
    // The left bumper never leaves fishing by accident: it changes the magnet there.
    expect(fishing).not.toContain('ready');
    expect([...PAD_HOLDS.values()]).toContain('throw');
  });

  it('give the pad every discrete action of the keyboard that plays, except the debug overlay', () => {
    // The horn (H) and "Recover vehicle" (R) are keyboard extras: controls target the keyboard
    // and mouse first (the recovery prompt is a button too).
    const keyboardDiscrete = Object.keys(DEFAULT_BINDINGS).filter(
      (action) =>
        !['forward', 'back', 'left', 'right', 'run', 'throw', 'debug', 'horn', 'recover'].includes(
          action,
        ),
    );
    const onPad = new Set([...PAD_ACTIONS.values(), ...FISHING_PAD_ACTIONS.values()]);
    for (const action of keyboardDiscrete) expect(onPad.has(action as never)).toBe(true);
  });
});

describe('pollPads context', () => {
  it('reads the context only when a button goes down, and fires the action of that context', () => {
    const context = vi.fn((): PadContext => 'fishing');
    const sink = { move: vi.fn(), press: vi.fn(), hold: vi.fn(), context };
    const first = pollPads([pad([0, 0], { 4: 1 })], new Map(), { x: 0, y: 0 }, sink);
    expect(sink.press).toHaveBeenCalledExactlyOnceWith('magnet');
    expect(context).toHaveBeenCalledTimes(1);

    context.mockClear();
    sink.press.mockClear();
    pollPads([pad([0, 0], { 4: 1 })], first.presses, first.move, sink);
    expect(context).not.toHaveBeenCalled();
    expect(sink.press).not.toHaveBeenCalled();
  });

  it('fishes from the left bumper when the sink gives no context', () => {
    const sink = { move: vi.fn(), press: vi.fn(), hold: vi.fn() };
    pollPads([pad([0, 0], { 4: 1 })], new Map(), { x: 0, y: 0 }, sink);
    expect(sink.press).toHaveBeenCalledExactlyOnceWith('ready');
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
