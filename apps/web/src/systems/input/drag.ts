import { onInputReset } from './input.ts';

/**
 * One pointer drag on an element, such as turning the camera by dragging on the world. It ends
 * cleanly whatever happens to the pointer: released, cancelled by the browser, its capture lost,
 * released somewhere the page never heard of (the next move reports no button down), or all
 * input released by the game (`releaseAll`: the window lost focus, the tab hid, a context menu
 * opened). A drag that cannot see its release never keeps turning the camera.
 */

/** What a drag reports. */
export interface DragHandlers {
  /** The pointer moved by this many CSS pixels since the last report. */
  readonly move: (dx: number, dy: number) => void;
  /** The drag ended, however it ended. */
  readonly end?: () => void;
}

/** The part of an element a drag listens to. */
export type DragSurface = Pick<
  HTMLElement,
  | 'addEventListener'
  | 'removeEventListener'
  | 'setPointerCapture'
  | 'releasePointerCapture'
  | 'hasPointerCapture'
>;

/** Bit of `PointerEvent.buttons` for the primary (left) button. */
const PRIMARY_BUTTONS = 1;

/** True for a press that starts a drag: the primary button, a touch, or a pen tip. */
export function startsDrag(event: Pick<PointerEvent, 'button' | 'isPrimary'>): boolean {
  return event.button === 0 && event.isPrimary;
}

/**
 * Lets the primary pointer drag on `surface`. Other buttons (the right button, the middle
 * button) start nothing.
 *
 * @returns A function that ends any drag and removes every listener.
 */
export function trackDrag(surface: DragSurface, handlers: DragHandlers): () => void {
  let last: { x: number; y: number; id: number } | undefined;

  const end = (): void => {
    if (last === undefined) return;
    const { id } = last;
    last = undefined;
    try {
      if (surface.hasPointerCapture(id)) surface.releasePointerCapture(id);
    } catch {
      // The pointer is already gone: nothing to release.
    }
    handlers.end?.();
  };
  const down = (event: PointerEvent): void => {
    if (!startsDrag(event)) return;
    end();
    last = { x: event.clientX, y: event.clientY, id: event.pointerId };
    try {
      surface.setPointerCapture(event.pointerId);
    } catch {
      // A pointer that is no longer active cannot be captured; the drag still works inside.
    }
  };
  const move = (event: PointerEvent): void => {
    if (last?.id !== event.pointerId) return;
    // The button went up where the page could not see it (outside the window, over a menu).
    if (event.pointerType === 'mouse' && (event.buttons & PRIMARY_BUTTONS) === 0) {
      end();
      return;
    }
    const dx = event.clientX - last.x;
    const dy = event.clientY - last.y;
    last = { x: event.clientX, y: event.clientY, id: event.pointerId };
    handlers.move(dx, dy);
  };
  const up = (event: PointerEvent): void => {
    if (last?.id === event.pointerId) end();
  };

  surface.addEventListener('pointerdown', down);
  surface.addEventListener('pointermove', move);
  surface.addEventListener('pointerup', up);
  surface.addEventListener('pointercancel', up);
  surface.addEventListener('lostpointercapture', up);
  const stopReset = onInputReset(end);
  return () => {
    stopReset();
    end();
    surface.removeEventListener('pointerdown', down);
    surface.removeEventListener('pointermove', move);
    surface.removeEventListener('pointerup', up);
    surface.removeEventListener('pointercancel', up);
    surface.removeEventListener('lostpointercapture', up);
  };
}
