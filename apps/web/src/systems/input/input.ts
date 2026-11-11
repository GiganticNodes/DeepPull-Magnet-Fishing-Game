import { useEffect } from 'react';

import {
  INPUT_ACTIONS,
  useSettingsStore,
  type Bindings,
  type InputAction,
} from '../../state/settings-store.ts';
import { startGamepadPolling } from './gamepad.ts';

/**
 * The one input system of the game (PRD 13.7). Keyboard, gamepad, and touch all write into the
 * same state, which the world reads inside its frame loop without React renders:
 *
 * - `readMove()` gives the movement axes for driving and walking, from -1 to 1.
 * - `isHeld(action)` tells whether an action is held down right now.
 * - `onAction(action, handler)` runs a handler once per press of a discrete action
 *   (interact, inventory, map, journal, close, debug).
 *
 * Keys come from the bindings in the settings store, so remapping takes effect at once. While a
 * text field, a select, or an editable element has focus, the keyboard does not play: typing in
 * a panel never drives the car. Tab opens the inventory from the world, but while a control of
 * the page has focus it moves the focus as usual, so every panel stays reachable by keyboard.
 */

/** Movement axes. `x` is right positive, `y` is forward positive. */
export interface MoveAxes {
  readonly x: number;
  readonly y: number;
}

/** Actions that fire once per press. */
export type DiscreteAction = Exclude<InputAction, 'forward' | 'back' | 'left' | 'right'>;

/** Devices that move with an analog value: a gamepad and the touch joystick. */
export type AnalogSource = 'stick' | 'gamepad' | 'touch';

const held = new Set<InputAction>();
const handlers = new Map<DiscreteAction, Set<() => void>>();
const analog = new Map<AnalogSource, MoveAxes>();

function clampAxis(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(-1, Math.min(1, value));
}

/**
 * The movement axes: held keys and every analog source (gamepad, touch joystick) added and
 * clamped, so a key and a stick never give more than full speed.
 */
export function readMove(): MoveAxes {
  let x = (held.has('right') ? 1 : 0) - (held.has('left') ? 1 : 0);
  let y = (held.has('forward') ? 1 : 0) - (held.has('back') ? 1 : 0);
  for (const axes of analog.values()) {
    x += axes.x;
    y += axes.y;
  }
  return { x: clampAxis(x), y: clampAxis(y) };
}

/** True while the action is held down. */
export function isHeld(action: InputAction): boolean {
  return held.has(action);
}

/**
 * Sets the analog axes of one device. Values are clamped. Each device keeps its own value, so a
 * pad at rest never cancels the touch joystick.
 *
 * @param source The device. Callers with one stick can leave it out.
 */
export function setAnalogMove(axes: MoveAxes, source: AnalogSource = 'stick'): void {
  const x = clampAxis(axes.x);
  const y = clampAxis(axes.y);
  if (x === 0 && y === 0) analog.delete(source);
  else analog.set(source, { x, y });
}

/**
 * Runs `handler` once per press of a discrete action.
 *
 * @returns A function that removes the handler.
 */
export function onAction(action: DiscreteAction, handler: () => void): () => void {
  const set = handlers.get(action) ?? new Set();
  set.add(handler);
  handlers.set(action, set);
  return () => {
    set.delete(handler);
  };
}

/** Fires a discrete action as if it was pressed: for gamepad buttons and touch buttons. */
export function triggerAction(action: DiscreteAction): void {
  for (const handler of [...(handlers.get(action) ?? [])]) handler();
}

/** Releases everything, for example when the window loses focus. */
export function releaseAll(): void {
  held.clear();
  analog.clear();
}

/** The action a key code is bound to, or undefined. */
export function actionOfKey(bindings: Bindings, code: string): InputAction | undefined {
  return INPUT_ACTIONS.find((action) => bindings[action].includes(code));
}

/** True when keyboard input belongs to a form control and not to the game. */
export function isTypingTarget(target: EventTarget | null): boolean {
  if (typeof HTMLElement === 'undefined' || !(target instanceof HTMLElement)) return false;
  if (target.isContentEditable) return true;
  const tag = target.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
}

/**
 * True when Tab should move the focus instead of playing: a control of the page (a button, a
 * sheet, a link) has focus, or Shift is held to go back. With the focus on the page itself,
 * which is where it rests while the player looks at the world, Tab is the game's.
 */
export function movesFocus(event: Pick<KeyboardEvent, 'code' | 'shiftKey' | 'target'>): boolean {
  if (event.code !== 'Tab') return false;
  if (event.shiftKey) return true;
  const { target } = event;
  if (typeof HTMLElement === 'undefined' || !(target instanceof HTMLElement)) return false;
  return target !== target.ownerDocument.body && target !== target.ownerDocument.documentElement;
}

function isDiscrete(action: InputAction): action is DiscreteAction {
  return action !== 'forward' && action !== 'back' && action !== 'left' && action !== 'right';
}

/** Handles a key press. Exported for tests; the hook below wires it to the window. */
export function handleKeyDown(event: KeyboardEvent, bindings: Bindings): void {
  if (event.ctrlKey || event.metaKey || event.altKey) return;
  if (isTypingTarget(event.target) || movesFocus(event)) return;
  const action = actionOfKey(bindings, event.code);
  if (action === undefined) return;
  // Tab moves focus in the page and F3 searches it; bound to the game they are the game's.
  event.preventDefault();
  if (isDiscrete(action)) {
    if (!event.repeat) triggerAction(action);
    return;
  }
  held.add(action);
}

/** Handles a key release. Exported for tests. */
export function handleKeyUp(event: KeyboardEvent, bindings: Bindings): void {
  const action = actionOfKey(bindings, event.code);
  if (action !== undefined) held.delete(action);
}

/** The gamepad writes into the same state as the keyboard. */
const GAMEPAD_SINK = {
  move: (axes: MoveAxes) => {
    setAnalogMove(axes, 'gamepad');
  },
  press: triggerAction,
};

/** Listens to the keyboard and the gamepads for the whole game. Mount it once. */
export function useInputCapture(): void {
  useEffect(() => {
    const down = (event: KeyboardEvent): void => {
      handleKeyDown(event, useSettingsStore.getState().bindings);
    };
    const up = (event: KeyboardEvent): void => {
      handleKeyUp(event, useSettingsStore.getState().bindings);
    };
    window.addEventListener('keydown', down);
    window.addEventListener('keyup', up);
    window.addEventListener('blur', releaseAll);
    const stopPads = startGamepadPolling(GAMEPAD_SINK);
    return () => {
      window.removeEventListener('keydown', down);
      window.removeEventListener('keyup', up);
      window.removeEventListener('blur', releaseAll);
      stopPads();
      releaseAll();
    };
  }, []);
}

/** Runs `handler` on each press of `action` while the component is mounted. */
export function useAction(action: DiscreteAction, handler: () => void): void {
  useEffect(() => onAction(action, handler), [action, handler]);
}
