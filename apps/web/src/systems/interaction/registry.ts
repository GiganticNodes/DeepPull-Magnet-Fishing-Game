import { create } from 'zustand';

import { headingOf, type Place, type Pose } from '../world-layout.ts';

/**
 * What the player on foot can walk up to and use (open world plan ruling 4): the characters of
 * Town, the angler, and the travel posts with the interact key (E), the vehicle with the vehicle
 * key (F), as in GTA V. Scenes register their interactables here; the on foot player picks, in
 * its frame loop, the one it faces for each key, the prompts show them (one per key, so never
 * two E prompts at once), and each key's action runs its own.
 *
 * Nothing here knows about the chain or about anything confidential: an interactable is a place,
 * a reach, a label, and what happens when it is used.
 */

/** The action that uses an interactable: E for most things, F to get in a vehicle. */
export type InteractKey = 'interact' | 'vehicle';

export interface Interactable {
  /** Unique among the registered interactables: `character:merchant`, `vehicle`. */
  readonly id: string;
  /** Where the player walks up to, on the ground. */
  readonly position: Place;
  /** How close the player has to stand, in meters. */
  readonly radius: number;
  /** A word or two for the prompt: `Merchant`, `Drive`. */
  readonly label: string;
  /**
   * True when the player reaches it within `radius` whatever way it faces: a parked vehicle,
   * which the figure walks around to its door on its own (`systems/driving/boarding.ts`).
   */
  readonly anyFacing?: boolean;
  /** The key that uses it: `interact` (E, the default) or `vehicle` (F). */
  readonly key?: InteractKey;
  readonly onInteract: () => void;
}

/** The key that uses `entry`. */
export function interactKeyOf(entry: Interactable): InteractKey {
  return entry.key ?? 'interact';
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
 * The one interactable of `key` the player can use now, so a single prompt shows per key: in
 * reach and in front of it, or so close that the way it faces does not matter. A target in
 * front beats one that is only close (beside or behind the player), as in GTA V; among equals
 * the nearest wins, and equal distances go to the lower id, so the choice never flickers between
 * two. Interactables of the other key never compete: a parked car beside the merchant leaves
 * the merchant to E.
 */
export function pickInteractable(
  candidates: Iterable<Interactable>,
  player: Pose,
  key: InteractKey = 'interact',
): Interactable | undefined {
  let best: Interactable | undefined;
  let bestDistance = Infinity;
  let bestInFront = false;
  for (const candidate of candidates) {
    if (interactKeyOf(candidate) !== key) continue;
    const distance = Math.hypot(candidate.position.x - player.x, candidate.position.z - player.z);
    if (distance > candidate.radius) continue;
    const inFront =
      candidate.anyFacing === true ||
      headingGap(faceToward(player, candidate.position), player.heading) <= FACING_HALF_ANGLE;
    if (!inFront && distance > CLOSE_METERS) continue;
    if (bestInFront && !inFront) continue;
    if (
      (inFront && !bestInFront) ||
      distance < bestDistance ||
      (distance === bestDistance && best !== undefined && candidate.id < best.id)
    ) {
      best = candidate;
      bestDistance = distance;
      bestInFront = inFront;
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
    const { focused, setFocused, boardable, setBoardable } = useInteractionStore.getState();
    if (focused?.id === entry.id) setFocused(undefined);
    if (boardable?.id === entry.id) setBoardable(undefined);
  };
}

/** Everything registered now. The frame loop iterates it; it allocates nothing. */
export function registeredInteractables(): Iterable<Interactable> {
  return registered.values();
}

interface InteractionState {
  /** The interactable of the interact key (E) the player faces now, which its prompt shows. */
  readonly focused: Interactable | undefined;
  /** Changes the focus. Writes only when the id changes, so the frame loop may call it freely. */
  readonly setFocused: (entry: Interactable | undefined) => void;
  /** The vehicle the player can get in with the vehicle key (F) now, which its prompt shows. */
  readonly boardable: Interactable | undefined;
  /** Changes the vehicle in reach. Writes only when the id changes. */
  readonly setBoardable: (entry: Interactable | undefined) => void;
}

export const useInteractionStore = create<InteractionState>()((set, get) => ({
  focused: undefined,
  setFocused(entry) {
    if (get().focused?.id !== entry?.id) set({ focused: entry });
  },
  boardable: undefined,
  setBoardable(entry) {
    if (get().boardable?.id !== entry?.id) set({ boardable: entry });
  },
}));

/** Uses the interactable of the interact key the player faces. Returns false when there is none. */
export function interactWithFocused(): boolean {
  const { focused } = useInteractionStore.getState();
  if (focused === undefined) return false;
  focused.onInteract();
  return true;
}

/** Gets in the vehicle in reach (the vehicle key). Returns false when there is none. */
export function boardFocused(): boolean {
  const { boardable } = useInteractionStore.getState();
  if (boardable === undefined) return false;
  boardable.onInteract();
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
