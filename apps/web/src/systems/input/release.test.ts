import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { DEFAULT_BINDINGS } from '../../state/settings-store.ts';
import { trackDrag, type DragSurface } from './drag.ts';
import {
  handleKeyDown,
  handleKeyUp,
  isHeld,
  listenForInput,
  onInputReset,
  readMove,
  releaseAll,
  setAnalogMove,
  setHeldFrom,
} from './input.ts';

/**
 * Held input never outlives the page's view of it: every way a key or a pointer release can be
 * lost (a context menu, alt-tab, a hidden tab, a lost pointer lock, a cancelled pointer) lets
 * go of what was held, so the player never walks or turns by himself.
 */

function key(type: 'keydown' | 'keyup', code: string, init: KeyboardEventInit = {}): KeyboardEvent {
  return new KeyboardEvent(type, { code, cancelable: true, bubbles: true, ...init });
}

/** A fake `window` and `document`, so visibility and pointer lock can be set. */
function fakeHost(): {
  win: EventTarget;
  doc: EventTarget & {
    visibilityState: DocumentVisibilityState;
    pointerLockElement: Element | null;
  };
  stop: () => void;
} {
  const win = new EventTarget();
  const visible: DocumentVisibilityState = 'visible';
  const doc = Object.assign(new EventTarget(), {
    visibilityState: visible,
    pointerLockElement: null as Element | null,
  });
  const stop = listenForInput({ window: win, document: doc }, () => DEFAULT_BINDINGS);
  return { win, doc, stop };
}

/** Holds W and D (walking and turning), Shift (running), and a pushed pad. */
function holdEverything(win: EventTarget): void {
  win.dispatchEvent(key('keydown', 'KeyW'));
  win.dispatchEvent(key('keydown', 'KeyD'));
  win.dispatchEvent(key('keydown', 'ShiftLeft', { shiftKey: true }));
  setAnalogMove({ x: 0.5, y: 0.5 }, 'gamepad');
  setHeldFrom('gamepad', 'run', true);
  expect(readMove()).toEqual({ x: 1, y: 1 });
  expect(isHeld('run')).toBe(true);
}

function expectReleased(): void {
  expect(readMove()).toEqual({ x: 0, y: 0 });
  expect(isHeld('run')).toBe(false);
  expect(isHeld('forward')).toBe(false);
  expect(isHeld('right')).toBe(false);
}

let host: ReturnType<typeof fakeHost>;

beforeEach(() => {
  host = fakeHost();
});

afterEach(() => {
  host.stop();
  releaseAll();
});

describe('held input is released when the page loses sight of it', () => {
  it('plays keys through the listeners and lets go on key up', () => {
    host.win.dispatchEvent(key('keydown', 'KeyW'));
    expect(readMove()).toEqual({ x: 0, y: 1 });
    host.win.dispatchEvent(key('keyup', 'KeyW'));
    expect(readMove()).toEqual({ x: 0, y: 0 });
  });

  it('releases everything when the window loses focus (alt-tab, a popup)', () => {
    holdEverything(host.win);
    host.win.dispatchEvent(new FocusEvent('blur'));
    expectReleased();
  });

  it('releases everything when the tab hides, and nothing when it shows', () => {
    holdEverything(host.win);
    host.doc.dispatchEvent(new Event('visibilitychange'));
    expect(isHeld('forward')).toBe(true);
    host.doc.visibilityState = 'hidden';
    host.doc.dispatchEvent(new Event('visibilitychange'));
    expectReleased();
  });

  it('releases everything when the page is left', () => {
    holdEverything(host.win);
    host.win.dispatchEvent(new Event('pagehide'));
    expectReleased();
  });

  it('releases everything when a context menu opens over the page', () => {
    holdEverything(host.win);
    const panel = document.createElement('div');
    document.body.append(panel);
    const menu = new MouseEvent('contextmenu', { bubbles: true, cancelable: true, shiftKey: true });
    Object.defineProperty(menu, 'target', { value: panel });
    host.win.dispatchEvent(menu);
    expect(menu.defaultPrevented).toBe(false);
    expectReleased();
    panel.remove();
  });

  it('keeps the browser menu closed over the game canvas, so key releases still arrive', () => {
    const canvas = document.createElement('canvas');
    document.body.append(canvas);
    host.win.dispatchEvent(key('keydown', 'KeyW'));
    const menu = new MouseEvent('contextmenu', { bubbles: true, cancelable: true });
    Object.defineProperty(menu, 'target', { value: canvas });
    host.win.dispatchEvent(menu);
    expect(menu.defaultPrevented).toBe(true);
    // No menu took the keyboard: W is still held until its key up, which the page sees.
    expect(isHeld('forward')).toBe(true);
    host.win.dispatchEvent(key('keyup', 'KeyW'));
    expect(isHeld('forward')).toBe(false);
    canvas.remove();
  });

  it('releases everything when pointer lock is lost, not when it is taken', () => {
    holdEverything(host.win);
    host.doc.pointerLockElement = document.body;
    host.doc.dispatchEvent(new Event('pointerlockchange'));
    expect(isHeld('forward')).toBe(true);
    host.doc.pointerLockElement = null;
    host.doc.dispatchEvent(new Event('pointerlockchange'));
    expectReleased();
  });

  it('releases the keys when the focus moves into a text field', () => {
    holdEverything(host.win);
    const button = document.createElement('button');
    const focusButton = new FocusEvent('focusin', { bubbles: true });
    Object.defineProperty(focusButton, 'target', { value: button });
    host.win.dispatchEvent(focusButton);
    expect(isHeld('forward')).toBe(true);
    const field = document.createElement('input');
    const focusField = new FocusEvent('focusin', { bubbles: true });
    Object.defineProperty(focusField, 'target', { value: field });
    host.win.dispatchEvent(focusField);
    expectReleased();
  });

  it('tells reset listeners, and stops telling them once removed', () => {
    const listener = vi.fn();
    const stop = onInputReset(listener);
    releaseAll();
    expect(listener).toHaveBeenCalledTimes(1);
    stop();
    releaseAll();
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it('removes every listener when stopped', () => {
    host.stop();
    host.win.dispatchEvent(key('keydown', 'KeyW'));
    expect(isHeld('forward')).toBe(false);
  });
});

describe('Shift cannot stay stuck', () => {
  it('lets go of run when a pointer event says Shift is up', () => {
    host.win.dispatchEvent(key('keydown', 'KeyW'));
    host.win.dispatchEvent(key('keydown', 'ShiftLeft', { shiftKey: true }));
    // The Shift key up was lost (made over a context menu); the next mouse move tells.
    host.win.dispatchEvent(new PointerEvent('pointermove', { shiftKey: true }));
    expect(isHeld('run')).toBe(true);
    host.win.dispatchEvent(new PointerEvent('pointermove', { shiftKey: false }));
    expect(isHeld('run')).toBe(false);
    expect(isHeld('forward')).toBe(true);
  });

  it('lets go of run when the next key event says Shift is up', () => {
    handleKeyDown(key('keydown', 'ShiftRight', { shiftKey: true }), DEFAULT_BINDINGS);
    handleKeyDown(key('keydown', 'KeyA', { shiftKey: true }), DEFAULT_BINDINGS);
    expect(isHeld('run')).toBe(true);
    handleKeyUp(key('keyup', 'KeyA', { shiftKey: false }));
    expect(isHeld('run')).toBe(false);
  });

  it('keeps run held by the pad while Shift is up', () => {
    setHeldFrom('gamepad', 'run', true);
    host.win.dispatchEvent(new PointerEvent('pointerdown', { shiftKey: false }));
    expect(isHeld('run')).toBe(true);
  });

  it('keeps an action held while another of its keys is still down', () => {
    handleKeyDown(key('keydown', 'KeyW'), DEFAULT_BINDINGS);
    handleKeyDown(key('keydown', 'ArrowUp'), DEFAULT_BINDINGS);
    handleKeyUp(key('keyup', 'KeyW'));
    expect(isHeld('forward')).toBe(true);
    handleKeyUp(key('keyup', 'ArrowUp'));
    expect(isHeld('forward')).toBe(false);
  });
});

/** A fake drag surface that records pointer capture. */
function fakeSurface(): DragSurface & EventTarget & { captured: Set<number> } {
  const target = new EventTarget();
  const captured = new Set<number>();
  return Object.assign(target, {
    captured,
    setPointerCapture: (id: number) => {
      captured.add(id);
    },
    releasePointerCapture: (id: number) => {
      captured.delete(id);
    },
    hasPointerCapture: (id: number) => captured.has(id),
  });
}

function pointer(type: string, init: PointerEventInit = {}): PointerEvent {
  return new PointerEvent(type, {
    pointerId: 1,
    pointerType: 'mouse',
    isPrimary: true,
    button: 0,
    buttons: 1,
    ...init,
  });
}

describe('a pointer drag always ends', () => {
  function startDrag(): {
    surface: ReturnType<typeof fakeSurface>;
    move: ReturnType<typeof vi.fn>;
    end: ReturnType<typeof vi.fn>;
    stop: () => void;
  } {
    const surface = fakeSurface();
    const move = vi.fn();
    const end = vi.fn();
    const stop = trackDrag(surface, { move, end });
    surface.dispatchEvent(pointer('pointerdown', { clientX: 10, clientY: 10 }));
    surface.dispatchEvent(pointer('pointermove', { clientX: 14, clientY: 9 }));
    expect(move).toHaveBeenLastCalledWith(4, -1);
    expect(surface.captured.has(1)).toBe(true);
    return { surface, move, end, stop };
  }

  it('ends on pointer up and releases the capture', () => {
    const drag = startDrag();
    drag.surface.dispatchEvent(pointer('pointerup', { buttons: 0 }));
    expect(drag.end).toHaveBeenCalledTimes(1);
    expect(drag.surface.captured.size).toBe(0);
    drag.surface.dispatchEvent(pointer('pointermove', { clientX: 40 }));
    expect(drag.move).toHaveBeenCalledTimes(1);
    drag.stop();
  });

  it.each(['pointercancel', 'lostpointercapture'])('ends on %s', (type) => {
    const drag = startDrag();
    drag.surface.dispatchEvent(pointer(type));
    expect(drag.end).toHaveBeenCalledTimes(1);
    drag.surface.dispatchEvent(pointer('pointermove', { clientX: 40 }));
    expect(drag.move).toHaveBeenCalledTimes(1);
    drag.stop();
  });

  it('ends when a move says the button went up unseen (outside the window)', () => {
    const drag = startDrag();
    drag.surface.dispatchEvent(pointer('pointermove', { clientX: 60, buttons: 0 }));
    expect(drag.move).toHaveBeenCalledTimes(1);
    expect(drag.end).toHaveBeenCalledTimes(1);
    drag.stop();
  });

  it('ends when the game releases all input (blur, a hidden tab, a context menu)', () => {
    const drag = startDrag();
    host.win.dispatchEvent(new FocusEvent('blur'));
    expect(drag.end).toHaveBeenCalledTimes(1);
    expect(drag.surface.captured.size).toBe(0);
    drag.surface.dispatchEvent(pointer('pointermove', { clientX: 40 }));
    expect(drag.move).toHaveBeenCalledTimes(1);
    drag.stop();
  });

  it('does not start with the right or the middle button', () => {
    const surface = fakeSurface();
    const move = vi.fn();
    const stop = trackDrag(surface, { move });
    for (const button of [1, 2]) {
      surface.dispatchEvent(pointer('pointerdown', { button, buttons: button === 2 ? 2 : 4 }));
      surface.dispatchEvent(pointer('pointermove', { clientX: 30, buttons: 2 }));
    }
    expect(move).not.toHaveBeenCalled();
    expect(surface.captured.size).toBe(0);
    stop();
  });

  it('ends a running drag when stopped', () => {
    const drag = startDrag();
    drag.stop();
    expect(drag.end).toHaveBeenCalledTimes(1);
    drag.surface.dispatchEvent(pointer('pointermove', { clientX: 40 }));
    expect(drag.move).toHaveBeenCalledTimes(1);
  });
});
