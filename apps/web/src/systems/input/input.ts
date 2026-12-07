import { useEffect } from 'react';

import {
  INPUT_ACTIONS,
  useSettingsStore,
  type Bindings,
  type InputAction,
} from '../../state/settings-store.ts';
import { noteInputDevice, pointerDevice } from '../../state/input-device-store.ts';
import { useFishingStore } from '../fishing/fishing-store.ts';
import { startGamepadPolling, type PadContext, type PadSink } from './gamepad.ts';

/**
 * The one input system of the game (PRD 13.7). Keyboard, gamepad, and touch all write into the
 * same state, which the world reads inside its frame loop without React renders:
 *
 * - `readMove()` gives the movement axes for driving and walking, from -1 to 1.
 * - `isHeld(action)` tells whether a held action (a movement key, or run) is down right now,
 *   from the keyboard or a device that holds it (`setHeldFrom`).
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

/**
 * Actions that count while their key is down: the four directions, run on foot, and the throw
 * button (fishing throws when it goes down, the vehicle brakes while it is down).
 */
export type HeldAction = 'forward' | 'back' | 'left' | 'right' | 'run' | 'throw';

/** Actions that fire once per press. */
export type DiscreteAction = Exclude<InputAction, HeldAction>;

const HELD_ACTIONS: ReadonlySet<InputAction> = new Set<HeldAction>([
  'forward',
  'back',
  'left',
  'right',
  'run',
  'throw',
]);

/** Devices that move with an analog value: a gamepad and the touch joystick. */
export type AnalogSource = 'stick' | 'gamepad' | 'touch';

/** Keys down now, by key code, with the held action each one holds. */
const heldKeys = new Map<string, HeldAction>();
/** Held actions of the devices without keys, per device: a pad's run button. */
const deviceHeld = new Map<AnalogSource, Set<HeldAction>>();
const handlers = new Map<DiscreteAction, Set<() => void>>();
/** Listeners of the moment a held action goes down (`onHeldPress`). */
const heldPressHandlers = new Map<HeldAction, Set<() => void>>();
const analog = new Map<AnalogSource, MoveAxes>();
/** What else lets go when everything is released: a camera drag, a map pan, the pad poller. */
const resetListeners = new Set<() => void>();
/** The holds on the game's input now (`holdInput`): while any is held, nothing plays. */
const inputHolds = new Set<symbol>();

/** The Shift keys: the only held keys whose state every later event reports (`shiftKey`). */
const SHIFT_CODES: ReadonlySet<string> = new Set(['ShiftLeft', 'ShiftRight']);

function keyHolds(action: HeldAction): boolean {
  for (const held of heldKeys.values()) if (held === action) return true;
  return false;
}

function clampAxis(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(-1, Math.min(1, value));
}

/**
 * The movement axes: held keys and every analog source (gamepad, touch joystick) added and
 * clamped, so a key and a stick never give more than full speed.
 */
export function readMove(): MoveAxes {
  if (inputHolds.size > 0) return { x: 0, y: 0 };
  let x = (keyHolds('right') ? 1 : 0) - (keyHolds('left') ? 1 : 0);
  let y = (keyHolds('forward') ? 1 : 0) - (keyHolds('back') ? 1 : 0);
  for (const axes of analog.values()) {
    x += axes.x;
    y += axes.y;
  }
  return { x: clampAxis(x), y: clampAxis(y) };
}

/** True while the action is held down, on the keyboard or on any device. */
export function isHeld(action: HeldAction): boolean {
  if (inputHolds.size > 0) return false;
  if (keyHolds(action)) return true;
  for (const actions of deviceHeld.values()) if (actions.has(action)) return true;
  return false;
}

/**
 * Holds or releases a held action from one device, such as the run button of a gamepad. Each
 * device keeps its own, so releasing the pad's button never releases the Shift key.
 */
export function setHeldFrom(source: AnalogSource, action: HeldAction, down: boolean): void {
  const actions = deviceHeld.get(source) ?? new Set<HeldAction>();
  if (down && !actions.has(action)) pressHeld(action);
  if (down) actions.add(action);
  else actions.delete(action);
  if (actions.size === 0) deviceHeld.delete(source);
  else deviceHeld.set(source, actions);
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

/**
 * Runs `handler` each time a held action goes down, from any device: for a press that must not
 * be missed between two reads of `isHeld`, such as the jump on Space (a tap can be shorter than
 * a physics step). Key repeats are not presses.
 *
 * @returns A function that removes the handler.
 */
export function onHeldPress(action: HeldAction, handler: () => void): () => void {
  const set = heldPressHandlers.get(action) ?? new Set();
  set.add(handler);
  heldPressHandlers.set(action, set);
  return () => {
    set.delete(handler);
  };
}

function pressHeld(action: HeldAction): void {
  if (inputHolds.size > 0) return;
  for (const handler of [...(heldPressHandlers.get(action) ?? [])]) handler();
}

/** Fires a discrete action as if it was pressed: for gamepad buttons and touch buttons. */
export function triggerAction(action: DiscreteAction): void {
  if (inputHolds.size > 0) return;
  for (const handler of [...(handlers.get(action) ?? [])]) handler();
}

/**
 * Releases everything: every key, stick, and device hold, and tells the `onInputReset`
 * listeners, so a camera drag or a map pan ends too. Called whenever the game can no longer see
 * releases (the window loses focus, the tab hides, a context menu opens, pointer lock ends).
 */
export function releaseAll(): void {
  heldKeys.clear();
  analog.clear();
  deviceHeld.clear();
  for (const listener of [...resetListeners]) listener();
}

/**
 * Holds all input of the game until the returned function is called: the movement reads zero,
 * held actions read up, and no action fires, from any device. For a screen that covers the
 * world (fast travel, `systems/fast-travel`), so a key held under it never walks the player off
 * the spot it was put on. Everything held is released first.
 *
 * @returns A function that ends this hold (other holds keep holding).
 */
export function holdInput(): () => void {
  const hold = Symbol('input hold');
  inputHolds.add(hold);
  releaseAll();
  return () => {
    inputHolds.delete(hold);
  };
}

/** True while a hold keeps the game's input from playing. */
export function isInputHeld(): boolean {
  return inputHolds.size > 0;
}

/**
 * Runs `listener` each time all input is released (`releaseAll`): for state outside this
 * module that waits for a release, such as a pointer drag.
 *
 * @returns A function that removes the listener.
 */
export function onInputReset(listener: () => void): () => void {
  resetListeners.add(listener);
  return () => {
    resetListeners.delete(listener);
  };
}

/**
 * Lets go of a Shift key that the event says is up. Every keyboard and pointer event carries
 * the real state of Shift, so a Shift release the page never saw (made over a context menu, or
 * in another window) is caught by the next event.
 */
export function reconcileModifiers(event: Pick<MouseEvent | KeyboardEvent, 'shiftKey'>): void {
  if (event.shiftKey) return;
  for (const code of SHIFT_CODES) heldKeys.delete(code);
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
  return !HELD_ACTIONS.has(action);
}

/** Handles a key press. Exported for tests; the hook below wires it to the window. */
export function handleKeyDown(event: KeyboardEvent, bindings: Bindings): void {
  reconcileModifiers(event);
  if (event.ctrlKey || event.metaKey || event.altKey) return;
  if (isTypingTarget(event.target) || movesFocus(event)) return;
  const action = actionOfKey(bindings, event.code);
  if (action === undefined) return;
  // Tab moves focus in the page and F3 searches it; bound to the game they are the game's.
  event.preventDefault();
  if (inputHolds.size > 0) return;
  if (isDiscrete(action)) {
    if (!event.repeat) triggerAction(action);
    return;
  }
  if (!heldKeys.has(event.code)) pressHeld(action);
  heldKeys.set(event.code, action);
}

/** Handles a key release. Exported for tests. */
export function handleKeyUp(event: KeyboardEvent): void {
  reconcileModifiers(event);
  // The key lets go of what it held when it went down, even after a rebinding in between.
  // Another key of the same action (W and Up) keeps holding it.
  heldKeys.delete(event.code);
}

/**
 * The gamepad writes into the same state as the keyboard. Its buttons mean the fishing ones
 * while the player fishes (the left bumper changes the magnet there and fishes elsewhere), and
 * any push or press makes the pad the device the prompts show.
 */
export const GAMEPAD_SINK: PadSink = {
  move: (axes: MoveAxes) => {
    if (axes.x !== 0 || axes.y !== 0) noteInputDevice('gamepad');
    setAnalogMove(axes, 'gamepad');
  },
  press: (action: DiscreteAction) => {
    noteInputDevice('gamepad');
    triggerAction(action);
  },
  hold: (action: HeldAction, down: boolean) => {
    if (down) noteInputDevice('gamepad');
    setHeldFrom('gamepad', action, down);
  },
  context: (): PadContext =>
    useFishingStore.getState().lakeId === undefined ? 'world' : 'fishing',
};

/** True for a drawn surface of the game (the world, the map): no browser menu opens over it. */
function isGameSurface(target: EventTarget | null): boolean {
  return typeof HTMLCanvasElement !== 'undefined' && target instanceof HTMLCanvasElement;
}

/**
 * Handles a right-click (or the menu key). Over the game's canvases the browser menu stays
 * closed, so the right button does nothing and every key release still reaches the game. Where
 * a menu does open (the DOM panels, text fields), the key releases go to the menu and never to
 * the page, so everything held is released first: no walking on by itself.
 */
export function handleContextMenu(event: MouseEvent): void {
  reconcileModifiers(event);
  if (!event.defaultPrevented && isGameSurface(event.target)) event.preventDefault();
  if (!event.defaultPrevented) releaseAll();
}

/** The parts of `window` and `document` the capture listens to. */
export interface InputHost {
  readonly window: Pick<Window, 'addEventListener' | 'removeEventListener'>;
  readonly document: Pick<
    Document,
    'addEventListener' | 'removeEventListener' | 'visibilityState' | 'pointerLockElement'
  >;
}

/**
 * Wires the keyboard to the game, and releases all input whenever the page can no longer see a
 * release: the window loses focus (alt-tab, a wallet popup, devtools), the tab hides or the
 * page is left, a context menu opens, pointer lock ends, or the focus moves into a text field.
 * Every pointer event also re-syncs Shift. Exported for tests; `useInputCapture` mounts it.
 *
 * @returns A function that removes every listener.
 */
export function listenForInput(
  host: InputHost,
  bindings: () => Bindings = () => useSettingsStore.getState().bindings,
): () => void {
  const { window: win, document: doc } = host;
  const down = (event: KeyboardEvent): void => {
    if (!event.repeat && !isTypingTarget(event.target)) noteInputDevice('keyboard');
    handleKeyDown(event, bindings());
  };
  const up = (event: KeyboardEvent): void => {
    handleKeyUp(event);
  };
  const hidden = (): void => {
    if (doc.visibilityState === 'hidden') releaseAll();
  };
  const lockLost = (): void => {
    if (doc.pointerLockElement === null) releaseAll();
  };
  const pointer = (event: PointerEvent): void => {
    reconcileModifiers(event);
    // A press, not a move: a mouse nudged on the desk keeps the pad's prompts.
    if (event.type === 'pointerdown') noteInputDevice(pointerDevice(event.pointerType));
  };
  const focusIn = (event: FocusEvent): void => {
    // Keys no longer play while a text field has the focus.
    if (isTypingTarget(event.target)) releaseAll();
  };
  const passive = { capture: true, passive: true } as const;
  win.addEventListener('keydown', down);
  win.addEventListener('keyup', up);
  win.addEventListener('blur', releaseAll);
  win.addEventListener('pagehide', releaseAll);
  win.addEventListener('contextmenu', handleContextMenu);
  win.addEventListener('pointerdown', pointer, passive);
  win.addEventListener('pointermove', pointer, passive);
  win.addEventListener('focusin', focusIn);
  doc.addEventListener('visibilitychange', hidden);
  doc.addEventListener('pointerlockchange', lockLost);
  return () => {
    win.removeEventListener('keydown', down);
    win.removeEventListener('keyup', up);
    win.removeEventListener('blur', releaseAll);
    win.removeEventListener('pagehide', releaseAll);
    win.removeEventListener('contextmenu', handleContextMenu);
    win.removeEventListener('pointerdown', pointer, passive);
    win.removeEventListener('pointermove', pointer, passive);
    win.removeEventListener('focusin', focusIn);
    doc.removeEventListener('visibilitychange', hidden);
    doc.removeEventListener('pointerlockchange', lockLost);
  };
}

/** Listens to the keyboard and the gamepads for the whole game. Mount it once. */
export function useInputCapture(): void {
  useEffect(() => {
    const stopListening = listenForInput({ window, document });
    const pads = startGamepadPolling(GAMEPAD_SINK);
    // A pad still pushed after a release is read again at its next poll.
    const stopResync = onInputReset(pads.resync);
    return () => {
      stopListening();
      stopResync();
      pads.stop();
      releaseAll();
    };
  }, []);
}

/** Runs `handler` on each press of `action` while the component is mounted. */
export function useAction(action: DiscreteAction, handler: () => void): void {
  useEffect(() => onAction(action, handler), [action, handler]);
}
