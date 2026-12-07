import type { DiscreteAction, HeldAction, MoveAxes } from './input.ts';

/**
 * Gamepads (PRD 13.7: driving and casting). A pad in the standard mapping drives with the left
 * stick and the triggers and presses the game's actions with its face buttons:
 *
 * | Control | Does |
 * | --- | --- |
 * | Left stick | Steers and walks |
 * | Left stick pressed in, held | Runs on foot |
 * | Right trigger, left trigger | Throttle, brake and reverse |
 * | D-pad | Steers and walks, like the stick |
 * | A (bottom) | Interact: talk, open, use a travel post |
 * | Y (top) | Get in or out of the vehicle (GTA V's button) |
 * | B (right) | Close |
 * | X (left) | Inventory |
 * | Menu (Start) | Map |
 * | View (Back) | Journal |
 * | Right bumper, held | Fishing: a press throws (on foot: jumps; at the wheel: brakes) |
 * | Left bumper | At a lake's shore: fishes, as T does. While fishing: changes the magnet |
 *
 * The left bumper is the pad's fish key (bug 90): on foot it is free, so wherever the fish
 * prompt shows it takes the magnet out (or starts the trip right at the shore), and while
 * fishing it changes the magnet as Q does. B puts the magnet away, as Escape does. The bumpers
 * zoom the map while it is open, where the fish action does nothing (a panel covers the world).
 *
 * The browser has no events for a stick, so pads are polled once per animation frame, and only
 * while a pad is connected: with no pad the game pays nothing.
 */

/** The part of a `Gamepad` the mapping reads. */
export interface PadState {
  /** False once the pad is unplugged: the browser may still list it for a moment. */
  readonly connected?: boolean;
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
  leftBumper: 4,
  rightBumper: 5,
  leftTrigger: 6,
  rightTrigger: 7,
  view: 8,
  menu: 9,
  leftStick: 10,
  up: 12,
  down: 13,
  left: 14,
  right: 15,
} as const;

/**
 * What the buttons mean now: in the world (walking, swimming, driving) or while fishing. Only the
 * left bumper changes between the two.
 */
export type PadContext = 'world' | 'fishing';

/** The action of each face button in the world, on foot or at the wheel. */
export const PAD_ACTIONS: ReadonlyMap<number, DiscreteAction> = new Map<number, DiscreteAction>([
  [BUTTON.a, 'interact'],
  [BUTTON.b, 'close'],
  [BUTTON.x, 'inventory'],
  [BUTTON.y, 'vehicle'],
  [BUTTON.menu, 'map'],
  [BUTTON.view, 'journal'],
  [BUTTON.leftBumper, 'ready'],
]);

/** The action of each face button while fishing: the left bumper changes the magnet. */
export const FISHING_PAD_ACTIONS: ReadonlyMap<number, DiscreteAction> = new Map<
  number,
  DiscreteAction
>(
  [...PAD_ACTIONS].map(([index, action]) => [
    index,
    index === BUTTON.leftBumper ? 'magnet' : action,
  ]),
);

/** The held action of each button that counts while it is down. */
export const PAD_HOLDS: ReadonlyMap<number, HeldAction> = new Map<number, HeldAction>([
  [BUTTON.leftStick, 'run'],
  [BUTTON.rightBumper, 'throw'],
]);

/** The action of each mapped button in `context`. */
export function padActions(context: PadContext): ReadonlyMap<number, DiscreteAction> {
  return context === 'fishing' ? FISHING_PAD_ACTIONS : PAD_ACTIONS;
}

/** How each mapped button reads on screen, as printed on an Xbox-style pad. */
const BUTTON_LABELS: ReadonlyMap<number, string> = new Map([
  [BUTTON.a, 'A'],
  [BUTTON.b, 'B'],
  [BUTTON.x, 'X'],
  [BUTTON.y, 'Y'],
  [BUTTON.leftBumper, 'LB'],
  [BUTTON.rightBumper, 'RB'],
  [BUTTON.view, 'View'],
  [BUTTON.menu, 'Menu'],
  [BUTTON.leftStick, 'LS'],
]);

/**
 * The pad button of an action in `context`, as it reads on screen (the fish prompt shows `LB`
 * when the player last played with a pad), or undefined when no button fires it there.
 */
export function padButtonLabel(
  action: DiscreteAction | HeldAction,
  context: PadContext = 'world',
): string | undefined {
  for (const [index, mapped] of padActions(context)) {
    if (mapped === action) return BUTTON_LABELS.get(index);
  }
  for (const [index, held] of PAD_HOLDS) {
    if (held === action) return BUTTON_LABELS.get(index);
  }
  return undefined;
}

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

/** The held actions of one pad whose buttons are down now. */
export function padHolds(pad: PadState): ReadonlySet<HeldAction> {
  const holds = new Set<HeldAction>();
  for (const [index, action] of PAD_HOLDS) if (isPressed(pad, index)) holds.add(action);
  return holds;
}

/**
 * The actions of the buttons that went down since the last poll: one per press, read in the
 * context of the moment of the press.
 */
export function pressedActions(
  previous: ReadonlySet<number>,
  current: ReadonlySet<number>,
  context: PadContext = 'world',
): DiscreteAction[] {
  const actions: DiscreteAction[] = [];
  const mapped = padActions(context);
  for (const index of current) {
    const action = mapped.get(index);
    if (action !== undefined && !previous.has(index)) actions.push(action);
  }
  return actions;
}

/** Where the polling loop sends what it reads. Real input in the game, fakes in tests. */
export interface PadSink {
  readonly move: (axes: MoveAxes) => void;
  readonly press: (action: DiscreteAction) => void;
  /** A held action went down or up: reported once per change. */
  readonly hold: (action: HeldAction, down: boolean) => void;
  /** What the buttons mean now; the world when left out. Read only when a button goes down. */
  readonly context?: () => PadContext;
}

/**
 * Reads every connected pad once and reports the movement (all pads added), the new presses,
 * and the held actions that went down or up (held on any pad). Returns the presses and the
 * holds of this poll, to compare with the next one.
 *
 * @param previous The presses of the last poll, per pad index.
 * @param lastMove The movement reported last: an unchanged movement is not reported again.
 * @param lastHolds The held actions reported down last.
 */
export function pollPads(
  pads: readonly (PadState | null)[],
  previous: ReadonlyMap<number, ReadonlySet<number>>,
  lastMove: MoveAxes,
  sink: PadSink,
  lastHolds: ReadonlySet<HeldAction> = new Set(),
): {
  readonly presses: Map<number, ReadonlySet<number>>;
  readonly move: MoveAxes;
  readonly holds: ReadonlySet<HeldAction>;
} {
  let x = 0;
  let y = 0;
  const presses = new Map<number, ReadonlySet<number>>();
  const holds = new Set<HeldAction>();
  pads.forEach((pad, index) => {
    // An unplugged pad holds nothing: its last stick and buttons are dropped.
    if (pad === null || pad.connected === false) return;
    const move = padMove(pad);
    x += move.x;
    y += move.y;
    const current = padPresses(pad);
    presses.set(index, current);
    const before = previous.get(index) ?? new Set<number>();
    // The context is read only when a button went down, not on every frame.
    const anyNew = [...current].some((button) => !before.has(button));
    const context = anyNew ? (sink.context?.() ?? 'world') : 'world';
    for (const action of pressedActions(before, current, context)) {
      sink.press(action);
    }
    for (const action of padHolds(pad)) holds.add(action);
  });
  const move = { x: clampAxis(x), y: clampAxis(y) };
  if (move.x !== lastMove.x || move.y !== lastMove.y) sink.move(move);
  for (const action of lastHolds) if (!holds.has(action)) sink.hold(action, false);
  for (const action of holds) if (!lastHolds.has(action)) sink.hold(action, true);
  return { presses, move, holds };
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

/** A running pad poller. */
export interface GamepadPolling {
  /** Stops polling and releases the pads' movement and holds. */
  readonly stop: () => void;
  /**
   * Forgets what was last reported, without reporting anything: after the game released all
   * input itself, the next poll reports the pads as they are now (a stick still pushed moves
   * again, a run button still held holds again).
   */
  readonly resync: () => void;
}

/**
 * Polls the pads of this browser while at least one is connected, and stops when the last one
 * leaves. Browsers announce a pad only after one of its buttons is pressed. An unplugged pad
 * releases its stick and buttons at once (`gamepaddisconnected`), not one frame later.
 *
 * @param pads Where the pads are read: the browser's, or fakes in tests.
 */
export function startGamepadPolling(
  sink: PadSink,
  pads: () => readonly (PadState | null)[] = browserPads,
): GamepadPolling {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') {
    return { stop: () => undefined, resync: () => undefined };
  }
  let frame: number | undefined;
  let previous: ReadonlyMap<number, ReadonlySet<number>> = new Map();
  let lastMove: MoveAxes = { x: 0, y: 0 };
  let lastHolds: ReadonlySet<HeldAction> = new Set();

  const poll = (): void => {
    const now = pads();
    const result = pollPads(now, previous, lastMove, sink, lastHolds);
    previous = result.presses;
    lastMove = result.move;
    lastHolds = result.holds;
    const anyPad = now.some((pad) => pad !== null && pad.connected !== false);
    frame = anyPad ? window.requestAnimationFrame(poll) : undefined;
    if (frame === undefined) release();
  };
  const release = (): void => {
    previous = new Map();
    if (lastMove.x !== 0 || lastMove.y !== 0) sink.move({ x: 0, y: 0 });
    lastMove = { x: 0, y: 0 };
    for (const action of lastHolds) sink.hold(action, false);
    lastHolds = new Set();
  };
  const start = (): void => {
    frame ??= window.requestAnimationFrame(poll);
  };
  const disconnected = (event: GamepadEvent): void => {
    // Drop the movement and holds at once; a pad still plugged in is reported again by the
    // next poll. The presses of the other pads are kept, so a held button does not fire again.
    const kept = new Map(previous);
    kept.delete(event.gamepad.index);
    release();
    previous = kept;
    if (frame !== undefined) {
      window.cancelAnimationFrame(frame);
      frame = undefined;
    }
    if (pads().some((pad) => pad !== null && pad.connected !== false)) start();
  };

  window.addEventListener('gamepadconnected', start);
  window.addEventListener('gamepaddisconnected', disconnected);
  // A pad that was connected before the game mounted is polled at once.
  if (pads().some((pad) => pad !== null && pad.connected !== false)) start();
  return {
    stop: () => {
      window.removeEventListener('gamepadconnected', start);
      window.removeEventListener('gamepaddisconnected', disconnected);
      if (frame !== undefined) window.cancelAnimationFrame(frame);
      frame = undefined;
      release();
    },
    resync: () => {
      // The presses stay: a button still held must not fire its action again.
      lastMove = { x: 0, y: 0 };
      lastHolds = new Set();
    },
  };
}
