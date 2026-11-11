import type { DiscreteAction, MoveAxes } from './input.ts';

/**
 * Gamepads (PRD 13.7: driving and casting). A pad in the standard mapping drives with the left
 * stick and the triggers and presses the game's actions with its face buttons:
 *
 * | Control | Does |
 * | --- | --- |
 * | Left stick | Steers and walks |
 * | Right trigger, left trigger | Throttle, brake and reverse |
 * | D-pad | Steers and walks, like the stick |
 * | A (bottom) | Interact: talk, open, cast |
 * | B (right) | Close |
 * | X (left) | Inventory |
 * | Y (top) | Map |
 * | View (Back) | Journal |
 *
 * The browser has no events for a stick, so pads are polled once per animation frame, and only
 * while a pad is connected: with no pad the game pays nothing.
 */

/** The part of a `Gamepad` the mapping reads. */
export interface PadState {
  readonly axes: readonly number[];
  readonly buttons: readonly { readonly pressed: boolean; readonly value: number }[];
}

/** Stick travel ignored around the center, where worn sticks rest. */
export const STICK_DEADZONE = 0.18;
/** Trigger travel ignored at rest. */
export const TRIGGER_DEADZONE = 0.05;

/** Button indexes of the standard mapping. */
const BUTTON = {
  a: 0,
  b: 1,
  x: 2,
  y: 3,
  leftTrigger: 6,
  rightTrigger: 7,
  view: 8,
  up: 12,
  down: 13,
  left: 14,
  right: 15,
} as const;

/** The action of each face button. */
export const PAD_ACTIONS: ReadonlyMap<number, DiscreteAction> = new Map<number, DiscreteAction>([
  [BUTTON.a, 'interact'],
  [BUTTON.b, 'close'],
  [BUTTON.x, 'inventory'],
  [BUTTON.y, 'map'],
  [BUTTON.view, 'journal'],
]);

function clampAxis(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(-1, Math.min(1, value));
}

function axis(pad: PadState, index: number): number {
  const value = pad.axes[index];
  return value === undefined || !Number.isFinite(value) ? 0 : value;
}

/** How far a button is pressed, 0 to 1: an analog trigger's travel, or 1 for a digital press. */
function buttonValue(pad: PadState, index: number): number {
  const button = pad.buttons[index];
  if (button === undefined) return 0;
  const value = Number.isFinite(button.value) ? Math.min(1, Math.max(0, button.value)) : 0;
  return value > 0 ? value : button.pressed ? 1 : 0;
}

function isPressed(pad: PadState, index: number): boolean {
  return pad.buttons[index]?.pressed === true;
}

/**
 * The left stick with a radial deadzone: the travel past the deadzone is rescaled to the full
 * range, so the stick starts from zero at the edge of the deadzone and still reaches 1.
 */
export function stickAxes(x: number, y: number, deadzone: number = STICK_DEADZONE): MoveAxes {
  const magnitude = Math.hypot(x, y);
  if (!Number.isFinite(magnitude) || magnitude <= deadzone) return { x: 0, y: 0 };
  const scaled = Math.min(1, (magnitude - deadzone) / (1 - deadzone));
  return { x: (x / magnitude) * scaled, y: (y / magnitude) * scaled };
}

/**
 * The movement of one pad: the left stick (up is forward), the triggers (right forward, left
 * back), and the d-pad, added and clamped like keys and a stick.
 */
export function padMove(pad: PadState): MoveAxes {
  // A stick reports up as negative.
  const stick = stickAxes(axis(pad, 0), -axis(pad, 1));
  const trigger = (index: number): number => {
    const value = buttonValue(pad, index);
    return value <= TRIGGER_DEADZONE ? 0 : value;
  };
  const dpadX = (isPressed(pad, BUTTON.right) ? 1 : 0) - (isPressed(pad, BUTTON.left) ? 1 : 0);
  const dpadY = (isPressed(pad, BUTTON.up) ? 1 : 0) - (isPressed(pad, BUTTON.down) ? 1 : 0);
  return {
    x: clampAxis(stick.x + dpadX),
    y: clampAxis(stick.y + trigger(BUTTON.rightTrigger) - trigger(BUTTON.leftTrigger) + dpadY),
  };
}

/** The pressed state of every mapped face button, by button index. */
export function padPresses(pad: PadState): ReadonlySet<number> {
  const pressed = new Set<number>();
  for (const index of PAD_ACTIONS.keys()) if (isPressed(pad, index)) pressed.add(index);
  return pressed;
}

/** The actions of the buttons that went down since the last poll: one per press. */
export function pressedActions(
  previous: ReadonlySet<number>,
  current: ReadonlySet<number>,
): DiscreteAction[] {
  const actions: DiscreteAction[] = [];
  for (const index of current) {
    const action = PAD_ACTIONS.get(index);
    if (action !== undefined && !previous.has(index)) actions.push(action);
  }
  return actions;
}

/** Where the polling loop sends what it reads. Real input in the game, fakes in tests. */
export interface PadSink {
  readonly move: (axes: MoveAxes) => void;
  readonly press: (action: DiscreteAction) => void;
}

/**
 * Reads every connected pad once and reports the movement (all pads added) and the new
 * presses. Returns the presses of this poll, to compare with the next one.
 *
 * @param previous The presses of the last poll, per pad index.
 * @param lastMove The movement reported last: an unchanged movement is not reported again.
 */
export function pollPads(
  pads: readonly (PadState | null)[],
  previous: ReadonlyMap<number, ReadonlySet<number>>,
  lastMove: MoveAxes,
  sink: PadSink,
): { readonly presses: Map<number, ReadonlySet<number>>; readonly move: MoveAxes } {
  let x = 0;
  let y = 0;
  const presses = new Map<number, ReadonlySet<number>>();
  pads.forEach((pad, index) => {
    if (pad === null) return;
    const move = padMove(pad);
    x += move.x;
    y += move.y;
    const current = padPresses(pad);
    presses.set(index, current);
    for (const action of pressedActions(previous.get(index) ?? new Set(), current)) {
      sink.press(action);
    }
  });
  const move = { x: clampAxis(x), y: clampAxis(y) };
  if (move.x !== lastMove.x || move.y !== lastMove.y) sink.move(move);
  return { presses, move };
}

/** The pads of this browser, or none where the Gamepad API is missing or blocked. */
function browserPads(): readonly (PadState | null)[] {
  try {
    return typeof navigator.getGamepads === 'function' ? navigator.getGamepads() : [];
  } catch {
    // A permissions policy may forbid the API.
    return [];
  }
}

/**
 * Polls the pads of this browser while at least one is connected, and stops when the last one
 * leaves. Browsers announce a pad only after one of its buttons is pressed.
 *
 * @returns A function that stops polling and releases the pad's movement.
 */
export function startGamepadPolling(sink: PadSink): () => void {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') return () => undefined;
  let frame: number | undefined;
  let previous: ReadonlyMap<number, ReadonlySet<number>> = new Map();
  let lastMove: MoveAxes = { x: 0, y: 0 };

  const poll = (): void => {
    const pads = browserPads();
    const result = pollPads(pads, previous, lastMove, sink);
    previous = result.presses;
    lastMove = result.move;
    frame = pads.some((pad) => pad !== null) ? window.requestAnimationFrame(poll) : undefined;
    if (frame === undefined) release();
  };
  const release = (): void => {
    previous = new Map();
    if (lastMove.x !== 0 || lastMove.y !== 0) sink.move({ x: 0, y: 0 });
    lastMove = { x: 0, y: 0 };
  };
  const start = (): void => {
    frame ??= window.requestAnimationFrame(poll);
  };

  window.addEventListener('gamepadconnected', start);
  // A pad that was connected before the game mounted is polled at once.
  if (browserPads().some((pad) => pad !== null)) start();
  return () => {
    window.removeEventListener('gamepadconnected', start);
    if (frame !== undefined) window.cancelAnimationFrame(frame);
    frame = undefined;
    release();
  };
}
