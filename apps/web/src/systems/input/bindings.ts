import { INPUT_ACTIONS, type Bindings, type InputAction } from '../../state/settings-store.ts';

/**
 * The logic of key remapping in the settings (PRD 19: remappable keys): what a captured key
 * press means, which keys an action gets, and how a key code reads on screen. Pure.
 */

/** The name of each action in the controls settings. */
export const ACTION_LABELS: Readonly<Record<InputAction, string>> = {
  forward: 'Forward',
  back: 'Back',
  left: 'Left',
  right: 'Right',
  interact: 'Interact',
  inventory: 'Inventory',
  map: 'Map',
  journal: 'Journal',
  close: 'Close',
  debug: 'Debug overlay',
};

/** Keys that only modify another key: they cannot be bound alone. */
const MODIFIER_CODES: ReadonlySet<string> = new Set([
  'ShiftLeft',
  'ShiftRight',
  'ControlLeft',
  'ControlRight',
  'AltLeft',
  'AltRight',
  'MetaLeft',
  'MetaRight',
  'OSLeft',
  'OSRight',
  'CapsLock',
  'Fn',
  'FnLock',
]);

/** The key that cancels a capture. It can still be bound by resetting to the defaults. */
export const CANCEL_CODE = 'Escape';

/** What one key press means while the settings wait for a key. */
export type CaptureOutcome =
  | { readonly kind: 'bind'; readonly code: string }
  | { readonly kind: 'cancel' }
  /** A modifier on its own, or a key with Ctrl, Alt, or Meta: wait for another key. */
  | { readonly kind: 'ignore' };

/** Reads a key press made while the settings wait for a key. */
export function captureOutcome(
  event: Pick<KeyboardEvent, 'code' | 'ctrlKey' | 'altKey' | 'metaKey'>,
): CaptureOutcome {
  if (event.code === CANCEL_CODE) return { kind: 'cancel' };
  if (event.code === '' || MODIFIER_CODES.has(event.code)) return { kind: 'ignore' };
  // The game ignores keys with these modifiers, so a key bound with one would never play.
  if (event.ctrlKey || event.altKey || event.metaKey) return { kind: 'ignore' };
  return { kind: 'bind', code: event.code };
}

/**
 * The keys of an action after a new key is captured for it: the new key replaces the first
 * key, the others stay (W becomes I, the arrow stays).
 */
export function withPrimaryKey(keys: readonly string[], code: string): readonly string[] {
  return [code, ...keys.slice(1).filter((key) => key !== code)];
}

/** The other action that loses `code` when it is bound to `action`, if any. */
export function displacedAction(
  bindings: Bindings,
  action: InputAction,
  code: string,
): InputAction | undefined {
  return INPUT_ACTIONS.find((other) => other !== action && bindings[other].includes(code));
}

const NAMED_KEYS: Readonly<Record<string, string>> = {
  ArrowUp: 'Up',
  ArrowDown: 'Down',
  ArrowLeft: 'Left',
  ArrowRight: 'Right',
  Escape: 'Esc',
  Space: 'Space',
  Enter: 'Enter',
  Tab: 'Tab',
  Backspace: 'Backspace',
  Backquote: '`',
  Minus: '-',
  Equal: '=',
  BracketLeft: '[',
  BracketRight: ']',
  Backslash: '\\',
  Semicolon: ';',
  Quote: "'",
  Comma: ',',
  Period: '.',
  Slash: '/',
  NumpadEnter: 'Num Enter',
  NumpadAdd: 'Num +',
  NumpadSubtract: 'Num -',
  NumpadMultiply: 'Num *',
  NumpadDivide: 'Num /',
  NumpadDecimal: 'Num .',
  PageUp: 'Page up',
  PageDown: 'Page down',
};

/** How a key code reads on screen: `KeyW` is W, `ArrowUp` is Up, `Numpad8` is Num 8. */
export function keyLabel(code: string): string {
  const named = NAMED_KEYS[code];
  if (named !== undefined) return named;
  const letter = /^Key([A-Z])$/.exec(code);
  if (letter?.[1] !== undefined) return letter[1];
  const digit = /^Digit(\d)$/.exec(code);
  if (digit?.[1] !== undefined) return digit[1];
  const numpad = /^Numpad(\d)$/.exec(code);
  if (numpad?.[1] !== undefined) return `Num ${numpad[1]}`;
  return code;
}

/** The keys of an action as one short line: `W, Up`. Empty when none is bound. */
export function keysLabel(keys: readonly string[]): string {
  return keys.map(keyLabel).join(', ');
}
