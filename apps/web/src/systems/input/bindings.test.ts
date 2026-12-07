import { describe, expect, it } from 'vitest';

import { DEFAULT_BINDINGS, INPUT_ACTIONS } from '../../state/settings-store.ts';
import {
  ACTION_LABELS,
  captureOutcome,
  displacedAction,
  keyLabel,
  keysLabel,
  withPrimaryKey,
} from './bindings.ts';

function press(
  code: string,
  modifiers: Partial<Record<'ctrlKey' | 'altKey' | 'metaKey', boolean>> = {},
) {
  return { code, ctrlKey: false, altKey: false, metaKey: false, ...modifiers };
}

describe('key capture', () => {
  it('binds a plain key, cancels on Escape, and waits past modifiers', () => {
    expect(captureOutcome(press('KeyI'))).toEqual({ kind: 'bind', code: 'KeyI' });
    expect(captureOutcome(press('Tab'))).toEqual({ kind: 'bind', code: 'Tab' });
    expect(captureOutcome(press('Escape'))).toEqual({ kind: 'cancel' });
    expect(captureOutcome(press('ShiftLeft'))).toEqual({ kind: 'ignore' });
    expect(captureOutcome(press('KeyS', { ctrlKey: true }))).toEqual({ kind: 'ignore' });
    expect(captureOutcome(press(''))).toEqual({ kind: 'ignore' });
  });

  it('lets run take a Shift key, and no other action', () => {
    expect(captureOutcome(press('ShiftLeft'), 'run')).toEqual({ kind: 'bind', code: 'ShiftLeft' });
    expect(captureOutcome(press('ShiftRight'), 'run')).toEqual({
      kind: 'bind',
      code: 'ShiftRight',
    });
    expect(captureOutcome(press('ShiftLeft'), 'interact')).toEqual({ kind: 'ignore' });
    expect(captureOutcome(press('ControlLeft', { ctrlKey: true }), 'run')).toEqual({
      kind: 'ignore',
    });
    expect(captureOutcome(press('KeyC'), 'run')).toEqual({ kind: 'bind', code: 'KeyC' });
    expect(captureOutcome(press('Escape'), 'run')).toEqual({ kind: 'cancel' });
  });

  it('replaces the first key of an action and keeps the others', () => {
    expect(withPrimaryKey(['KeyW', 'ArrowUp'], 'KeyI')).toEqual(['KeyI', 'ArrowUp']);
    expect(withPrimaryKey(['KeyW', 'ArrowUp'], 'ArrowUp')).toEqual(['ArrowUp']);
    expect(withPrimaryKey([], 'KeyF')).toEqual(['KeyF']);
  });

  it('names the action that loses a key to another one', () => {
    expect(displacedAction(DEFAULT_BINDINGS, 'map', 'KeyE')).toBe('interact');
    expect(displacedAction(DEFAULT_BINDINGS, 'interact', 'KeyE')).toBeUndefined();
    expect(displacedAction(DEFAULT_BINDINGS, 'map', 'KeyZ')).toBeUndefined();
    expect(displacedAction(DEFAULT_BINDINGS, 'map', 'KeyQ')).toBe('magnet');
    // The vehicle key (F) is checked like every other: taking F from it, or E for it, says so.
    expect(displacedAction(DEFAULT_BINDINGS, 'journal', 'KeyF')).toBe('vehicle');
    expect(displacedAction(DEFAULT_BINDINGS, 'vehicle', 'KeyE')).toBe('interact');
    expect(displacedAction(DEFAULT_BINDINGS, 'vehicle', 'KeyF')).toBeUndefined();
  });

  it('labels the vehicle action for the controls settings', () => {
    expect(ACTION_LABELS.vehicle).toBe('Enter or exit vehicle');
  });
});

describe('key labels', () => {
  it('read like the keys on the keyboard', () => {
    expect(keyLabel('KeyW')).toBe('W');
    expect(keyLabel('Digit4')).toBe('4');
    expect(keyLabel('ArrowUp')).toBe('Up');
    expect(keyLabel('Numpad8')).toBe('Num 8');
    expect(keyLabel('Escape')).toBe('Esc');
    expect(keyLabel('F3')).toBe('F3');
    expect(keysLabel(DEFAULT_BINDINGS.forward)).toBe('W, Up');
    expect(keysLabel([])).toBe('');
    expect(keysLabel(DEFAULT_BINDINGS.run)).toBe('Left Shift, Right Shift');
    expect(ACTION_LABELS.run).toBe('Run');
  });

  it('name every action', () => {
    for (const action of INPUT_ACTIONS) expect(ACTION_LABELS[action].length).toBeGreaterThan(0);
  });
});
