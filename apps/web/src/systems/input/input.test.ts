import { afterEach, describe, expect, it, vi } from 'vitest';

import { DEFAULT_BINDINGS } from '../../state/settings-store.ts';
import {
  actionOfKey,
  handleKeyDown,
  handleKeyUp,
  holdInput,
  isHeld,
  isInputHeld,
  isTypingTarget,
  movesFocus,
  onAction,
  onHeldPress,
  readMove,
  releaseAll,
  setAnalogMove,
  setHeldFrom,
  triggerAction,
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
    expect(actionOfKey(DEFAULT_BINDINGS, 'KeyQ')).toBe('magnet');
    expect(actionOfKey(DEFAULT_BINDINGS, 'KeyZ')).toBeUndefined();
  });

  it('holds movement keys until they are released and reads them as axes', () => {
    handleKeyDown(key('KeyW'), DEFAULT_BINDINGS);
    handleKeyDown(key('KeyD'), DEFAULT_BINDINGS);
    expect(isHeld('forward')).toBe(true);
    expect(readMove()).toEqual({ x: 1, y: 1 });
    handleKeyUp(key('KeyW'));
    expect(readMove()).toEqual({ x: 1, y: 0 });
  });

  it('holds run with Shift while walking, and fires nothing for it', () => {
    const interact = vi.fn();
    const stop = onAction('interact', interact);
    handleKeyDown(key('KeyW'), DEFAULT_BINDINGS);
    handleKeyDown(key('ShiftLeft', { shiftKey: true }), DEFAULT_BINDINGS);
    expect(isHeld('run')).toBe(true);
    expect(isHeld('forward')).toBe(true);
    // W pressed with Shift already down still walks.
    handleKeyDown(key('KeyA', { shiftKey: true }), DEFAULT_BINDINGS);
    expect(readMove()).toEqual({ x: -1, y: 1 });
    handleKeyUp(key('ShiftLeft'));
    expect(isHeld('run')).toBe(false);
    expect(isHeld('forward')).toBe(true);
    handleKeyDown(key('ShiftRight', { shiftKey: true }), DEFAULT_BINDINGS);
    expect(isHeld('run')).toBe(true);
    expect(interact).not.toHaveBeenCalled();
    stop();
  });

  it('holds run from a device apart from the keyboard', () => {
    setHeldFrom('gamepad', 'run', true);
    expect(isHeld('run')).toBe(true);
    handleKeyDown(key('ShiftLeft', { shiftKey: true }), DEFAULT_BINDINGS);
    setHeldFrom('gamepad', 'run', false);
    // The Shift key still holds it.
    expect(isHeld('run')).toBe(true);
    handleKeyUp(key('ShiftLeft'));
    expect(isHeld('run')).toBe(false);
    setHeldFrom('gamepad', 'run', true);
    releaseAll();
    expect(isHeld('run')).toBe(false);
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

  it('holds every input while a hold is on, from every device, until each hold ends', () => {
    const interact = vi.fn();
    const press = vi.fn();
    const stopInteract = onAction('interact', interact);
    const stopJump = onHeldPress('throw', press);
    handleKeyDown(key('KeyW'), DEFAULT_BINDINGS);
    const first = holdInput();
    const second = holdInput();
    expect(isInputHeld()).toBe(true);
    // What was held lets go, and nothing new gets through.
    expect(readMove()).toEqual({ x: 0, y: 0 });
    handleKeyDown(key('KeyD'), DEFAULT_BINDINGS);
    handleKeyDown(key('KeyE'), DEFAULT_BINDINGS);
    setAnalogMove({ x: 1, y: 1 });
    setHeldFrom('gamepad', 'throw', true);
    triggerAction('interact');
    expect(readMove()).toEqual({ x: 0, y: 0 });
    expect(isHeld('throw')).toBe(false);
    expect(interact).not.toHaveBeenCalled();
    expect(press).not.toHaveBeenCalled();
    first();
    expect(isInputHeld()).toBe(true);
    second();
    expect(isInputHeld()).toBe(false);
    setHeldFrom('gamepad', 'throw', false);
    triggerAction('interact');
    expect(interact).toHaveBeenCalledTimes(1);
    stopInteract();
    stopJump();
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

  it('keeps one analog value per device, so a pad at rest never cancels the joystick', () => {
    setAnalogMove({ x: 0.4, y: 0.2 }, 'touch');
    setAnalogMove({ x: 0, y: 0 }, 'gamepad');
    expect(readMove().x).toBeCloseTo(0.4);
    setAnalogMove({ x: 0.4, y: 0.9 }, 'gamepad');
    expect(readMove()).toEqual({ x: 0.8, y: 1 });
    setAnalogMove({ x: 0, y: 0 }, 'touch');
    expect(readMove().x).toBeCloseTo(0.4);
    releaseAll();
    expect(readMove()).toEqual({ x: 0, y: 0 });
  });

  it('lets Tab move the focus while a control of the page has focus', () => {
    const inventory = vi.fn();
    const stop = onAction('inventory', inventory);
    const button = document.createElement('button');
    document.body.append(button);
    const onButton = key('Tab', {}, button);
    handleKeyDown(onButton, DEFAULT_BINDINGS);
    expect(onButton.defaultPrevented).toBe(false);
    const back = key('Tab', { shiftKey: true }, document.body);
    handleKeyDown(back, DEFAULT_BINDINGS);
    expect(back.defaultPrevented).toBe(false);
    expect(inventory).not.toHaveBeenCalled();

    // On the page itself, where the focus rests while the player looks at the world.
    const onPage = key('Tab', {}, document.body);
    handleKeyDown(onPage, DEFAULT_BINDINGS);
    expect(onPage.defaultPrevented).toBe(true);
    expect(inventory).toHaveBeenCalledTimes(1);
    expect(movesFocus(key('KeyE', {}, button))).toBe(false);
    button.remove();
    stop();
  });

  it('toggles the debug overlay with F3 and keeps F3 from searching the page', () => {
    expect(DEFAULT_BINDINGS.debug).toEqual(['F3']);
    const debug = vi.fn();
    const stop = onAction('debug', debug);
    const f3 = key('F3');
    handleKeyDown(f3, DEFAULT_BINDINGS);
    expect(debug).toHaveBeenCalledTimes(1);
    expect(f3.defaultPrevented).toBe(true);
    stop();
  });

  it('fires the handlers of an action from a gamepad or touch button', () => {
    const map = vi.fn();
    const stop = onAction('map', map);
    triggerAction('map');
    expect(map).toHaveBeenCalledTimes(1);
    stop();
    triggerAction('map');
    expect(map).toHaveBeenCalledTimes(1);
  });
});
