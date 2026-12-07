import { describe, expect, it } from 'vitest';

import { releaseAll } from '../input/input.ts';
import {
  CLICK_MS,
  CLICK_SLOP_PX,
  ThrowGate,
  spotPressLake,
  trackWorldClick,
  type ClickTarget,
} from './spot-throw.ts';

type Listener = (event: PointerEvent) => void;

/** A stand-in element or window that remembers its listeners and fires them. */
function target() {
  const listeners = new Map<string, Set<Listener>>();
  return {
    addEventListener(type: string, listener: Listener) {
      const set = listeners.get(type) ?? new Set();
      set.add(listener);
      listeners.set(type, set);
    },
    removeEventListener(type: string, listener: Listener) {
      listeners.get(type)?.delete(listener);
    },
    fire(type: string, event: Partial<PointerEvent>) {
      for (const listener of listeners.get(type) ?? []) listener(event as PointerEvent);
    },
    count: () => [...listeners.values()].reduce((sum, set) => sum + set.size, 0),
  };
}

const mouse = (x: number, y: number, button = 0): Partial<PointerEvent> => ({
  pointerType: 'mouse',
  button,
  clientX: x,
  clientY: y,
});

function setup() {
  const canvas = target();
  const page = target();
  let time = 0;
  let clicks = 0;
  const stop = trackWorldClick(
    canvas as unknown as ClickTarget,
    page as unknown as Pick<Window, 'addEventListener' | 'removeEventListener'>,
    () => {
      clicks += 1;
    },
    () => time,
  );
  return {
    canvas,
    page,
    stop,
    clicks: () => clicks,
    advance: (ms: number) => {
      time += ms;
    },
  };
}

describe('the throw at a fishing spot', () => {
  it('starts fishing only at a spot, while not fishing, with no panel open', () => {
    const at = {
      shore: { lakeId: 2 as const, atSpot: true },
      fishingLake: undefined,
      panelOpen: false,
    };
    expect(spotPressLake(at)).toBe(2);
    // Along the rest of the shore Space jumps: the fish key fishes there.
    expect(spotPressLake({ ...at, shore: { lakeId: 2, atSpot: false } })).toBeUndefined();
    expect(spotPressLake({ ...at, shore: undefined })).toBeUndefined();
    expect(spotPressLake({ ...at, fishingLake: 2 })).toBeUndefined();
    expect(spotPressLake({ ...at, panelOpen: true })).toBeUndefined();
  });

  it('holds back the press that started fishing until it is let go', () => {
    const gate = new ThrowGate(true);
    expect(gate.pass(true)).toBe(false);
    expect(gate.pass(true)).toBe(false);
    expect(gate.pass(false)).toBe(false);
    expect(gate.pass(true)).toBe(true);
    expect(gate.pass(false)).toBe(false);
  });

  it('lets a throw through at once when nothing was held at the start', () => {
    const gate = new ThrowGate(false);
    expect(gate.pass(true)).toBe(true);
  });

  it('counts a new press even when it was let go before the frame read it', () => {
    const gate = new ThrowGate(true);
    // The click that started fishing, still down: held back.
    expect(gate.pass(true)).toBe(false);
    // Let go and clicked again between two frames: a new press throws.
    expect(gate.pass(false, true)).toBe(true);
    expect(gate.pass(false)).toBe(false);
    expect(new ThrowGate(false).pass(false, true)).toBe(true);
  });

  it('counts a left click on the world that does not drag', () => {
    const { canvas, page, clicks, advance } = setup();
    canvas.fire('pointerdown', mouse(100, 100));
    advance(120);
    page.fire('pointerup', mouse(100 + CLICK_SLOP_PX - 1, 100));
    expect(clicks()).toBe(1);
  });

  it('ignores a drag, a long press, the other buttons, and touch', () => {
    const { canvas, page, clicks, advance } = setup();
    canvas.fire('pointerdown', mouse(100, 100));
    page.fire('pointerup', mouse(100 + CLICK_SLOP_PX + 5, 100));
    canvas.fire('pointerdown', mouse(100, 100));
    advance(CLICK_MS + 1);
    page.fire('pointerup', mouse(100, 100));
    canvas.fire('pointerdown', mouse(100, 100, 2));
    page.fire('pointerup', mouse(100, 100, 2));
    canvas.fire('pointerdown', { ...mouse(100, 100), pointerType: 'touch' });
    page.fire('pointerup', { ...mouse(100, 100), pointerType: 'touch' });
    // A release with no press on the world (a click on the HUD).
    page.fire('pointerup', mouse(100, 100));
    expect(clicks()).toBe(0);
  });

  it('forgets a press when all input is released, and removes every listener', () => {
    const { canvas, page, clicks, stop } = setup();
    canvas.fire('pointerdown', mouse(100, 100));
    releaseAll();
    page.fire('pointerup', mouse(100, 100));
    expect(clicks()).toBe(0);
    stop();
    expect(canvas.count() + page.count()).toBe(0);
  });
});
