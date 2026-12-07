import { describe, expect, it } from 'vitest';

import { releaseAll } from '../../systems/input/input.ts';
import { trackFishingPointer, type PointerPage, type PointerSurface } from './fishing-pointer.ts';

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

function setup() {
  const canvas = target();
  const page = target();
  const pointer = trackFishingPointer(
    canvas as unknown as PointerSurface,
    page as unknown as PointerPage,
  );
  return { canvas, page, pointer };
}

const mouse = { pointerType: 'mouse', isPrimary: true, pointerId: 1 } as const;
const finger = { pointerType: 'touch', isPrimary: true, pointerId: 7 } as const;

describe('the pointer while fishing', () => {
  it('adds up mouse movement without a button and hands it over once', () => {
    const { page, pointer } = setup();
    page.fire('pointermove', { ...mouse, movementX: 5, movementY: -2, buttons: 0 });
    page.fire('pointermove', { ...mouse, movementX: 3, movementY: 1, buttons: 0 });
    expect(pointer.takeMove()).toEqual({ dx: 8, dy: -1 });
    expect(pointer.takeMove()).toEqual({ dx: 0, dy: 0 });
    pointer.stop();
  });

  it('holds the throw while the left button is down over the world', () => {
    const { canvas, page, pointer } = setup();
    canvas.fire('pointerdown', { ...mouse, button: 2 });
    expect(pointer.throwHeld()).toBe(false);
    canvas.fire('pointerdown', { ...mouse, button: 0 });
    expect(pointer.throwHeld()).toBe(true);
    page.fire('pointerup', { ...mouse, button: 0 });
    expect(pointer.throwHeld()).toBe(false);
    pointer.stop();
  });

  it('keeps a click shorter than a frame as one press', () => {
    const { canvas, page, pointer } = setup();
    expect(pointer.takePress()).toBe(false);
    canvas.fire('pointerdown', { ...mouse, button: 0 });
    page.fire('pointerup', { ...mouse, button: 0 });
    expect(pointer.throwHeld()).toBe(false);
    expect(pointer.takePress()).toBe(true);
    expect(pointer.takePress()).toBe(false);
    // The right button never throws.
    canvas.fire('pointerdown', { ...mouse, button: 2 });
    expect(pointer.takePress()).toBe(false);
    pointer.stop();
  });

  it('ends a hold whose release it never heard', () => {
    const { canvas, page, pointer } = setup();
    canvas.fire('pointerdown', { ...mouse, button: 0 });
    page.fire('pointermove', { ...mouse, movementX: 1, movementY: 0, buttons: 0 });
    expect(pointer.throwHeld()).toBe(false);
    canvas.fire('pointerdown', { ...mouse, button: 0 });
    releaseAll();
    expect(pointer.throwHeld()).toBe(false);
    pointer.stop();
  });

  it('aims with a finger dragged over the world, which never throws', () => {
    const { canvas, page, pointer } = setup();
    canvas.fire('pointerdown', { ...finger, clientX: 100, clientY: 100 });
    page.fire('pointermove', { ...finger, clientX: 130, clientY: 90 });
    expect(pointer.takeMove()).toEqual({ dx: 30, dy: -10 });
    expect(pointer.throwHeld()).toBe(false);
    page.fire('pointerup', { ...finger });
    page.fire('pointermove', { ...finger, clientX: 200, clientY: 90 });
    expect(pointer.takeMove()).toEqual({ dx: 0, dy: 0 });
    pointer.stop();
  });

  it('removes every listener when stopped', () => {
    const { canvas, page, pointer } = setup();
    pointer.stop();
    expect(canvas.count() + page.count()).toBe(0);
  });
});
