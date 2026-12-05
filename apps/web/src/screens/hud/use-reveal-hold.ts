import { useEffect, useState } from 'react';

import { useFishingStore } from '../../systems/fishing/fishing-store.ts';
import { revealPending } from '../../systems/fishing/reveal-hold.ts';

/** How often the pending reveal is checked while a cast runs, in milliseconds. */
const CHECK_MS = 150;

/**
 * True while the player's cast is still out of sight (`revealPending`): the HUD's counters keep
 * what they showed before the throw. Checked on a short timer only while a cast runs.
 */
export function useRevealPending(): boolean {
  const cast = useFishingStore((state) => state.cast);
  const [pending, setPending] = useState(false);
  useEffect(() => {
    const check = (): boolean => {
      const now = revealPending(useFishingStore.getState().cast, performance.now());
      setPending(now);
      return now;
    };
    if (!check() && (cast === undefined || cast.phase === 'failed')) return;
    const timer = window.setInterval(() => {
      if (!check()) window.clearInterval(timer);
    }, CHECK_MS);
    return () => {
      window.clearInterval(timer);
    };
  }, [cast]);
  return pending;
}

/**
 * The value a HUD counter shows: the newest one, or while `pending` the one it showed before.
 * Takes primitives only (a new object each render would never settle).
 */
export function useRevealHold<T extends bigint | number | string | undefined>(
  value: T,
  pending: boolean,
): T {
  const [held, setHeld] = useState(value);
  if (!pending && held !== value) setHeld(value);
  return pending ? held : value;
}
