import { useSyncExternalStore } from 'react';

/**
 * Browsers let a page play sound only after the player interacted with it. Audio starts on the
 * first gesture: the context is created (or resumed) inside the gesture's own handler, which
 * Safari requires, and is resumed again on later gestures whenever the browser suspended it.
 */

/** The gestures that count as an interaction for autoplay. */
export const GESTURES = ['pointerdown', 'keydown', 'touchend'] as const;

const GESTURE_OPTIONS: AddEventListenerOptions = { capture: true, passive: true };

/** True when the page had a gesture before this code loaded: the wallet was connected. */
function hadGesture(): boolean {
  try {
    const activation = (navigator as Partial<Navigator>).userActivation;
    return activation?.hasBeenActive === true;
  } catch {
    return false;
  }
}

let gestured = false;

function subscribe(onChange: () => void): () => void {
  const handler = (): void => {
    gestured = true;
    onChange();
  };
  for (const gesture of GESTURES) window.addEventListener(gesture, handler, GESTURE_OPTIONS);
  return () => {
    for (const gesture of GESTURES) window.removeEventListener(gesture, handler, GESTURE_OPTIONS);
  };
}

function isActivated(): boolean {
  return gestured || hadGesture();
}

/** True once the player interacted with the page, so audio may start. */
export function useUserActivation(): boolean {
  return useSyncExternalStore(subscribe, isActivated, () => false);
}

/**
 * Keeps an audio context running while the page shows: resumes it on every gesture until it
 * runs, suspends it while the tab is hidden, and resumes it when the tab comes back. A
 * suspended context costs no audio processing.
 *
 * @returns A function that stops watching.
 */
export function keepRunning(context: AudioContext, doc: Document = document): () => void {
  const resume = (): void => {
    if (doc.hidden || context.state === 'running') return;
    context.resume().catch(() => undefined);
  };
  const onVisibility = (): void => {
    if (doc.hidden) context.suspend().catch(() => undefined);
    else resume();
  };
  for (const gesture of GESTURES) window.addEventListener(gesture, resume, GESTURE_OPTIONS);
  doc.addEventListener('visibilitychange', onVisibility);
  resume();
  return () => {
    for (const gesture of GESTURES) window.removeEventListener(gesture, resume, GESTURE_OPTIONS);
    doc.removeEventListener('visibilitychange', onVisibility);
  };
}
