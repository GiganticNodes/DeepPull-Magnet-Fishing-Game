import { useSyncExternalStore } from 'react';

/**
 * Whether the debug overlay shows. The overlay above the canvas and the probe inside it both
 * follow this one flag, so that nothing measures while nobody looks (ADR 0003). It is not a
 * setting: every visit starts with the overlay hidden.
 */

let visible = false;
const listeners = new Set<() => void>();

export function isDebugVisible(): boolean {
  return visible;
}

export function setDebugVisible(next: boolean): void {
  if (next === visible) return;
  visible = next;
  for (const listener of [...listeners]) listener();
}

/** Shows the overlay when hidden and hides it when shown: the debug key. */
export function toggleDebug(): void {
  setDebugVisible(!visible);
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** True while the overlay shows. */
export function useDebugVisible(): boolean {
  return useSyncExternalStore(subscribe, isDebugVisible, () => false);
}
