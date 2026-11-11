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

  it('replaces the first key of an action and keeps the others', () => {
    expect(withPrimaryKey(['KeyW', 'ArrowUp'], 'KeyI')).toEqual(['KeyI', 'ArrowUp']);
    expect(withPrimaryKey(['KeyW', 'ArrowUp'], 'ArrowUp')).toEqual(['ArrowUp']);
    expect(withPrimaryKey([], 'KeyF')).toEqual(['KeyF']);
  });

  it('names the action that loses a key to another one', () => {
    expect(displacedAction(DEFAULT_BINDINGS, 'map', 'KeyE')).toBe('interact');
    expect(displacedAction(DEFAULT_BINDINGS, 'interact', 'KeyE')).toBeUndefined();
    expect(displacedAction(DEFAULT_BINDINGS, 'map', 'KeyQ')).toBeUndefined();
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
  });

  it('name every action', () => {
    for (const action of INPUT_ACTIONS) expect(ACTION_LABELS[action].length).toBeGreaterThan(0);
  });
});
