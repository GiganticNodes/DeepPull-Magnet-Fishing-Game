import { create } from 'zustand';

import { headingOf, type Place, type Pose } from '../world-layout.ts';

/**
 * What the player on foot can walk up to and use with the interact key (open world plan ruling
 * 4): the characters of Town, the angler, and the fishing spot of every lake. Scenes register
 * their interactables here; the on foot player picks the one it faces in its frame loop, the
 * prompt shows it, and the interact action runs it.
 *
 * Nothing here knows about the chain or about anything confidential: an interactable is a place,
 * a reach, a label, and what happens when it is used.
 */

export interface Interactable {
  /** Unique among the registered interactables: `character:merchant`, `fishing:1`. */
  readonly id: string;
  /** Where the player walks up to, on the ground. */
  readonly position: Place;
  /** How close the player has to stand, in meters. */
  readonly radius: number;
  /** A word or two for the prompt: `Merchant`, `Fish`. */
  readonly label: string;
  /**
   * True when the player reaches it within `radius` whatever way it faces: a parked vehicle,
   * which the figure walks around to its door on its own (`systems/driving/boarding.ts`).
   */
  readonly anyFacing?: boolean;
  readonly onInteract: () => void;
}

/** Half the angle of the cone in front of the player in which a target counts as faced. */
export const FACING_HALF_ANGLE = (70 * Math.PI) / 180;

/** Closer than this, the player reaches a target whatever way it faces. */
export const CLOSE_METERS = 1.2;

/** The smallest angle between two headings, from 0 to PI. */
export function headingGap(a: number, b: number): number {
  const gap = Math.abs(a - b) % (2 * Math.PI);
  return gap > Math.PI ? 2 * Math.PI - gap : gap;
}

/** The heading that faces `target` from `from`. */
export function faceToward(from: Place, target: Place): number {
  return headingOf(target.x - from.x, target.z - from.z);
}

/**
 * The interactable the player can use now: in reach and in front of it, or so close that the
 * way it faces does not matter. The nearest one wins; equal distances go to the lower id, so the
 * choice never flickers between two.
 */
export function pickInteractable(
  candidates: Iterable<Interactable>,
  player: Pose,
): Interactable | undefined {
  let best: Interactable | undefined;
  let bestDistance = Infinity;
  for (const candidate of candidates) {
    const distance = Math.hypot(candidate.position.x - player.x, candidate.position.z - player.z);
    if (distance > candidate.radius) continue;
    const faced =
      candidate.anyFacing === true ||
      distance <= CLOSE_METERS ||
      headingGap(faceToward(player, candidate.position), player.heading) <= FACING_HALF_ANGLE;
    if (!faced) continue;
    if (
      distance < bestDistance ||
      (distance === bestDistance && best !== undefined && candidate.id < best.id)
    ) {
      best = candidate;
      bestDistance = distance;
    }
  }
  return best;
}

const registered = new Map<string, Interactable>();

/**
 * Adds an interactable, or replaces the one with the same id.
 *
 * @returns A function that removes it again.
 */
export function registerInteractable(entry: Interactable): () => void {
  registered.set(entry.id, entry);
  return () => {
    if (registered.get(entry.id) === entry) registered.delete(entry.id);
    const { focused, setFocused } = useInteractionStore.getState();
    if (focused?.id === entry.id) setFocused(undefined);
  };
}

/** Everything registered now. The frame loop iterates it; it allocates nothing. */
export function registeredInteractables(): Iterable<Interactable> {
  return registered.values();
}

interface InteractionState {
  /** The interactable the player faces now, which the prompt shows. */
  readonly focused: Interactable | undefined;
  /** Changes the focus. Writes only when the id changes, so the frame loop may call it freely. */
  readonly setFocused: (entry: Interactable | undefined) => void;
}

export const useInteractionStore = create<InteractionState>()((set, get) => ({
  focused: undefined,
  setFocused(entry) {
    if (get().focused?.id !== entry?.id) set({ focused: entry });
  },
}));

/** Uses the interactable the player faces. Returns false when there is none. */
export function interactWithFocused(): boolean {
  const { focused } = useInteractionStore.getState();
  if (focused === undefined) return false;
  focused.onInteract();
  return true;
}

const KEY_NAMES: Readonly<Record<string, string>> = {
  Space: 'Space',
  Enter: 'Enter',
  Escape: 'Esc',
  Tab: 'Tab',
  ArrowUp: 'Up',
  ArrowDown: 'Down',
  ArrowLeft: 'Left',
  ArrowRight: 'Right',
  ShiftLeft: 'Shift',
  ShiftRight: 'Shift',
  ControlLeft: 'Ctrl',
  ControlRight: 'Ctrl',
};

/** A short name of a `KeyboardEvent.code` for a prompt: `KeyE` is `E`, `Digit3` is `3`. */
export function keyLabel(code: string): string {
  const named = KEY_NAMES[code];
  if (named !== undefined) return named;
  const match = /^(?:Key|Digit|Numpad)(.+)$/.exec(code);
  return match?.[1] ?? code;
}
