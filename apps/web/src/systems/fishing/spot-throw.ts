import type { LakeId } from '@deeppull/game-data';

import { onInputReset } from '../input/input.ts';
import type { ShoreFocus } from './shore-watch.ts';

/**
 * A click starts fishing at a fishing spot (bug 51). A player standing at a lake's own fishing
 * spot (its jetty or dock) who clicks the world means to fish: the click does what the fish key
 * does there (take out the magnet, or start the trip right at the shore), instead of nothing.
 * Space never starts fishing: until the player fishes it jumps, at a spot and along the whole
 * shore (bug 137); the fish key (T) works everywhere on the shore (bug 87). The press that
 * started fishing never throws by itself: the controls wait for its release (`ThrowGate`).
 */

/** What decides whether a click on the world starts fishing. */
export interface SpotPress {
  /** The shore the player stands at (`shore-watch.ts`), undefined anywhere else. */
  readonly shore: ShoreFocus | undefined;
  /** The lake the player fishes at, undefined while not fishing. */
  readonly fishingLake: LakeId | undefined;
  /** True while a panel covers the world: its keys and clicks are its own. */
  readonly panelOpen: boolean;
}

/** The lake whose fishing a click on the world starts, or undefined when it means nothing. */
export function spotPressLake(press: SpotPress): LakeId | undefined {
  if (press.fishingLake !== undefined || press.panelOpen) return undefined;
  return press.shore?.atSpot === true ? press.shore.lakeId : undefined;
}

/**
 * Holds a throw back until the throw input has been seen up once: a press that was already
 * down when fishing began (the press that began it) never throws. A press that went down since
 * the last frame (`pressed`) is new, so it always counts, even when it was let go again before
 * the frame read the input.
 */
export class ThrowGate {
  private armed: boolean;

  constructor(heldAtStart: boolean) {
    this.armed = !heldAtStart;
  }

  /** The throw input as the controls should see it this frame. */
  pass(held: boolean, pressed = false): boolean {
    if (!held || pressed) this.armed = true;
    return this.armed && (held || pressed);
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
