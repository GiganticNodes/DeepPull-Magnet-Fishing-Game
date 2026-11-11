import { useSyncExternalStore } from 'react';

/** A primary pointer that is a finger: phones and tablets, not a laptop with a touch screen. */
const QUERY = '(pointer: coarse)';

function query(): MediaQueryList | undefined {
  try {
    return typeof window.matchMedia === 'function' ? window.matchMedia(QUERY) : undefined;
  } catch {
    return undefined;
  }
}

function subscribe(onChange: () => void): () => void {
  const list = query();
  list?.addEventListener('change', onChange);
  return () => {
    list?.removeEventListener('change', onChange);
  };
}

function isCoarse(): boolean {
  return query()?.matches ?? false;
}

/** True on a touch device, and again whenever that changes (a tablet docked to a keyboard). */
export function useCoarsePointer(): boolean {
  return useSyncExternalStore(subscribe, isCoarse, () => false);
}
