import { useSyncExternalStore } from 'react';

import { useSettingsStore } from '../state/settings-store.ts';

const QUERY = '(prefers-reduced-motion: reduce)';

function subscribe(onChange: () => void): () => void {
  const query = window.matchMedia(QUERY);
  query.addEventListener('change', onChange);
  return () => {
    query.removeEventListener('change', onChange);
  };
}

function prefersReducedMotion(): boolean {
  return window.matchMedia(QUERY).matches;
}

/**
 * True when the player asked for less motion: in the game settings, or, while the settings
 * follow the system, in the operating system. Scenes then keep the movement that carries
 * meaning and drop shakes, pulses, and flashes.
 */
export function useReducedMotion(): boolean {
  const setting = useSettingsStore((state) => state.reducedMotion);
  const system = useSyncExternalStore(subscribe, prefersReducedMotion, () => false);
  return setting === 'system' ? system : setting === 'on';
}
