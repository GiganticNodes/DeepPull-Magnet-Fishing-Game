import { isLakeId, type LakeId } from '@deeppull/game-data';

import { onInputReset } from '../input/input.ts';

/**
 * The throw starts fishing at a fishing spot (bug 51). A player standing at a lake's fishing
 * spot who holds the throw key or clicks the world means to fish: the press does what E or F
 * does there (take out the magnet, or start the trip right at the shore), instead of nothing.
 * The press that starts fishing never throws by itself: the controls wait for its release
 * (`ThrowGate`).
 */

/** The lake of a fishing spot's interactable id (`fishing:2`), or undefined. */
export function spotLake(id: string | undefined): LakeId | undefined {
  const lakeId = Number(/^fishing:(\d)$/.exec(id ?? '')?.[1]);
  return isLakeId(lakeId) ? lakeId : undefined;
}

/** What decides whether a throw press starts fishing. */
export interface SpotPress {
  /** The interactable the player stands at. */
  readonly focusedId: string | undefined;
  /** The lake the player fishes at, undefined while not fishing. */
  readonly fishingLake: LakeId | undefined;
  /** True while a panel covers the world: its keys and clicks are its own. */
  readonly panelOpen: boolean;
}

/** The lake whose fishing a throw press starts, or undefined when the press means nothing. */
export function spotPressLake(press: SpotPress): LakeId | undefined {
  if (press.fishingLake !== undefined || press.panelOpen) return undefined;
  return spotLake(press.focusedId);
}

/**
 * Holds a throw back until the throw input has been seen up once: a press that was already
 * down when fishing began (the press that began it) neither winds up nor throws.
 */
export class ThrowGate {
  private armed: boolean;

  constructor(heldAtStart: boolean) {
    this.armed = !heldAtStart;
  }

  /** The throw input as the controls should see it this frame. */
  pass(held: boolean): boolean {
    if (!held) this.armed = true;
    return this.armed && held;
  }
}

/** A press and release this close together, in pixels and milliseconds, is a click. */
export const CLICK_SLOP_PX = 8;
export const CLICK_MS = 600;

/** The part of an element or the window the click listener needs. */
export type ClickTarget = Pick<HTMLElement, 'addEventListener' | 'removeEventListener'>;

/**
 * Calls `onClick` for a left click of the mouse on `surface` (the world's canvas): pressed and
 * let go without dragging, so turning the camera never starts fishing.
 *
 * @returns A function that removes the listeners.
 */
export function trackWorldClick(
  surface: ClickTarget,
  page: Pick<Window, 'addEventListener' | 'removeEventListener'>,
  onClick: () => void,
  clock: () => number = () => performance.now(),
): () => void {
  let pressed: { x: number; y: number; at: number } | undefined;
  const down = (event: PointerEvent): void => {
    if (event.pointerType !== 'mouse' || event.button !== 0) return;
    pressed = { x: event.clientX, y: event.clientY, at: clock() };
  };
  const up = (event: PointerEvent): void => {
    if (event.pointerType !== 'mouse' || event.button !== 0 || pressed === undefined) return;
    const { x, y, at } = pressed;
    pressed = undefined;
    const still = Math.hypot(event.clientX - x, event.clientY - y) <= CLICK_SLOP_PX;
    if (still && clock() - at <= CLICK_MS) onClick();
  };
  const cancel = (): void => {
    pressed = undefined;
  };
  surface.addEventListener('pointerdown', down);
  page.addEventListener('pointerup', up);
  page.addEventListener('pointercancel', cancel);
  const stopReset = onInputReset(cancel);
  return () => {
    surface.removeEventListener('pointerdown', down);
    page.removeEventListener('pointerup', up);
    page.removeEventListener('pointercancel', cancel);
    stopReset();
  };
}
