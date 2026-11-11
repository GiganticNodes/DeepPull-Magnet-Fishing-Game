import { afterEach, describe, expect, it, vi } from 'vitest';

import { DEFAULT_BINDINGS } from '../../state/settings-store.ts';
import {
  actionOfKey,
  handleKeyDown,
  handleKeyUp,
  isHeld,
  isTypingTarget,
  onAction,
  readMove,
  releaseAll,
  setAnalogMove,
} from './input.ts';

function key(code: string, init: KeyboardEventInit = {}, target?: EventTarget): KeyboardEvent {
  const event = new KeyboardEvent('keydown', { code, cancelable: true, ...init });
  if (target !== undefined) Object.defineProperty(event, 'target', { value: target });
  return event;
}

afterEach(() => {
  releaseAll();
});

describe('input', () => {
  it('finds the action of a key from the bindings', () => {
    expect(actionOfKey(DEFAULT_BINDINGS, 'KeyW')).toBe('forward');
    expect(actionOfKey(DEFAULT_BINDINGS, 'ArrowLeft')).toBe('left');
    expect(actionOfKey(DEFAULT_BINDINGS, 'KeyQ')).toBeUndefined();
  });

  it('holds movement keys until they are released and reads them as axes', () => {
    handleKeyDown(key('KeyW'), DEFAULT_BINDINGS);
    handleKeyDown(key('KeyD'), DEFAULT_BINDINGS);
    expect(isHeld('forward')).toBe(true);
    expect(readMove()).toEqual({ x: 1, y: 1 });
    handleKeyUp(key('KeyW'), DEFAULT_BINDINGS);
    expect(readMove()).toEqual({ x: 1, y: 0 });
  });

  it('adds a stick to the keys and never goes past full speed', () => {
    setAnalogMove({ x: -0.5, y: 0.8 });
    expect(readMove()).toEqual({ x: -0.5, y: 0.8 });
    handleKeyDown(key('KeyW'), DEFAULT_BINDINGS);
    expect(readMove().y).toBe(1);
    setAnalogMove({ x: Number.NaN, y: 4 });
    expect(readMove()).toEqual({ x: 0, y: 1 });
  });

  it('fires a discrete action once per press, not on key repeat', () => {
    const interact = vi.fn();
    const stop = onAction('interact', interact);
    handleKeyDown(key('KeyE'), DEFAULT_BINDINGS);
    handleKeyDown(key('KeyE', { repeat: true }), DEFAULT_BINDINGS);
    expect(interact).toHaveBeenCalledTimes(1);
    stop();
    handleKeyDown(key('KeyE'), DEFAULT_BINDINGS);
    expect(interact).toHaveBeenCalledTimes(1);
  });

  it('ignores keys typed into a form control and keys with a modifier', () => {
    const field = document.createElement('input');
    handleKeyDown(key('KeyW', {}, field), DEFAULT_BINDINGS);
    handleKeyDown(key('KeyW', { ctrlKey: true }), DEFAULT_BINDINGS);
    expect(isHeld('forward')).toBe(false);
    expect(isTypingTarget(field)).toBe(true);
    expect(isTypingTarget(document.createElement('button'))).toBe(false);
  });

  it('takes Tab for the inventory instead of moving the focus', () => {
    const inventory = vi.fn();
    const stop = onAction('inventory', inventory);
    const tab = key('Tab');
    handleKeyDown(tab, DEFAULT_BINDINGS);
    expect(tab.defaultPrevented).toBe(true);
    expect(inventory).toHaveBeenCalledTimes(1);
    stop();
  });

  it('releases every key and the stick when the window loses focus', () => {
    handleKeyDown(key('KeyS'), DEFAULT_BINDINGS);
    setAnalogMove({ x: 1, y: 0 });
    releaseAll();
    expect(readMove()).toEqual({ x: 0, y: 0 });
  });
});
