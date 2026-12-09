import { useInputDeviceStore, type InputDevice } from '../../state/input-device-store.ts';
import { useSettingsStore } from '../../state/settings-store.ts';
import { useWorldStore } from '../../state/world-store.ts';
import { holdLabel } from '../../systems/fishing/fish-reason.ts';
import { FISH_LABEL, useShoreStore } from '../../systems/fishing/shore-watch.ts';
import { padButtonLabel } from '../../systems/input/gamepad.ts';
import { keyLabel } from '../../systems/interaction/registry.ts';

/**
 * The key cap of a prompt (bug 90): the key of the action for a player at the keyboard, the pad
 * button for a player with a gamepad (`LB` to fish, `A` to interact, `Y` for the vehicle), and
 * none on a touch screen, where the prompt itself is the button.
 */

/** The prompts that show a key cap. */
export type PromptAction = 'interact' | 'vehicle' | 'ready' | 'recover';

/** What a prompt's key cap shows. */
export interface PromptKey {
  readonly label: string;
  /** True for a pad button: drawn as a pebble, not a key cap. */
  readonly pad: boolean;
}

/**
 * The key cap of `action` for `device`, or undefined when there is nothing to press.
 *
 * @param keys The keys bound to the action, the first one shown.
 */
export function promptKey(
  action: PromptAction,
  device: InputDevice,
  keys: readonly string[],
): PromptKey | undefined {
  if (device === 'touch') return undefined;
  if (device === 'gamepad') {
    const button = padButtonLabel(action);
    if (button !== undefined) return { label: button, pad: true };
  }
  const key = keys[0];
  return key === undefined ? undefined : { label: keyLabel(key), pad: false };
}

/** The key cap of `action` for the device the player last played with. */
export function usePromptKey(action: PromptAction): PromptKey | undefined {
  const device = useInputDeviceStore((state) => state.device);
  const keys = useSettingsStore((state) => state.bindings[action]);
  return promptKey(action, device, keys);
}

/**
 * The words of the fish prompt while it shows, else undefined: the player walks (not driving,
 * not on the road, not fishing already) at a lake's shore. The fish prompt and the touch fish
 * button both show on this, so a tap is offered exactly where T, or LB on a pad, works.
 */
export function useFishPrompt(): string | undefined {
  const focus = useShoreStore((state) => state.focus);
  const label = useShoreStore((state) =>
    state.focus === undefined ? undefined : state.labels[state.focus.lakeId],
  );
  const walking = useWorldStore(
    (state) => state.mode === 'onFoot' && state.area !== 'road' && state.focus !== 'fishing',
  );
  if (focus === undefined || !walking) return undefined;
  // Where no cast can go from (in the water, past the grid's reach) it says why (bug 138).
  if (focus.hold !== undefined) return holdLabel(focus.hold);
  return label ?? FISH_LABEL;
}

/**
 * True while the fish prompt of the shore the player stands at cannot fish yet: it counts down,
 * it says why not, or no magnet works there. The prompt shows dimmed, and a press only nudges it.
 */
export function useFishPromptWaiting(): boolean {
  return useShoreStore((state) => {
    if (state.focus === undefined) return false;
    if (state.focus.hold !== undefined) return true;
    return state.waiting[state.focus.lakeId] ?? false;
  });
}
