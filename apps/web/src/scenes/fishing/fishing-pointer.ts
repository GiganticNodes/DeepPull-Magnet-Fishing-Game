import { onInputReset } from '../../systems/input/input.ts';

/**
 * The pointer over the world while the player fishes (PRD 13.7): a mouse moved over the world
 * turns the aim and moves it nearer or farther without any button, and a press of its left button
 * throws; a finger dragged over the world aims too, while the throw button of the touch controls
 * throws. Movement adds up between frames and the rig takes it once per frame (`takeMove`).
 */

/** The part of an element the pointer listens to. */
export type PointerSurface = Pick<HTMLElement, 'addEventListener' | 'removeEventListener'>;
/** The part of the page the pointer listens to. */
export type PointerPage = Pick<Window, 'addEventListener' | 'removeEventListener'>;

/** What the pointer reports to the rig. */
export interface FishingPointer {
  /** Pixels moved since the last call, then cleared. */
  readonly takeMove: () => { readonly dx: number; readonly dy: number };
  /** True while the left mouse button is held over the world. */
  readonly throwHeld: () => boolean;
  /**
   * True once after the left button went down over the world since the last call, then cleared:
   * a click shorter than a frame still throws.
   */
  readonly takePress: () => boolean;
  /** Removes every listener. */
  readonly stop: () => void;
}

/** Bit of `PointerEvent.buttons` for the primary (left) button. */
const PRIMARY_BUTTONS = 1;

/**
 * Listens to the pointer until `stop`: presses on `surface` (the world's canvas), and moves and
 * releases on `page` (the window), so the aim keeps following a mouse over the HUD and a release
 * anywhere ends the throw's hold.
 */
export function trackFishingPointer(surface: PointerSurface, page: PointerPage): FishingPointer {
  let dx = 0;
  let dy = 0;
  let held = false;
  let pressed = false;
  /** The finger that aims, and where it was. */
  let finger: { id: number; x: number; y: number } | undefined;

  const move = (event: PointerEvent): void => {
    if (event.pointerType === 'mouse') {
      dx += Number.isFinite(event.movementX) ? event.movementX : 0;
      dy += Number.isFinite(event.movementY) ? event.movementY : 0;
      // A release the page never heard of (outside the window) ends the hold.
      if (held && (event.buttons & PRIMARY_BUTTONS) === 0) held = false;
      return;
    }
    if (finger?.id !== event.pointerId) return;
    dx += event.clientX - finger.x;
    dy += event.clientY - finger.y;
    finger = { id: event.pointerId, x: event.clientX, y: event.clientY };
  };
  const down = (event: PointerEvent): void => {
    if (event.pointerType === 'mouse') {
      if (event.button === 0) {
        held = true;
        pressed = true;
      }
      return;
    }
    if (event.isPrimary) finger = { id: event.pointerId, x: event.clientX, y: event.clientY };
  };
  const up = (event: PointerEvent): void => {
    if (event.pointerType === 'mouse') {
      if (event.button === 0) held = false;
      return;
    }
    if (finger?.id === event.pointerId) finger = undefined;
  };
  const release = (): void => {
    held = false;
    pressed = false;
    finger = undefined;
  };

  surface.addEventListener('pointerdown', down);
  page.addEventListener('pointermove', move);
  page.addEventListener('pointerup', up);
  page.addEventListener('pointercancel', up);
  const stopReset = onInputReset(release);

  return {
    takeMove() {
      const taken = { dx, dy };
      dx = 0;
      dy = 0;
      return taken;
    },
    throwHeld: () => held,
    takePress() {
      const taken = pressed;
      pressed = false;
      return taken;
    },
    stop() {
      surface.removeEventListener('pointerdown', down);
      page.removeEventListener('pointermove', move);
      page.removeEventListener('pointerup', up);
      page.removeEventListener('pointercancel', up);
      stopReset();
      release();
    },
  };
}
