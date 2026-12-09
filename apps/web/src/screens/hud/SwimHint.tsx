import './edge-hint.css';

import { useEffect } from 'react';

import { SWIM_HINT_SHOW_MS, useSwimHintStore } from '../../state/swim-hint-store.ts';

/**
 * The hint up while the player swims and tries something that needs dry land
 * (`state/swim-hint-store.ts`): one line for a few seconds, in the style of the edge hint.
 */
export function SwimHint() {
  const hint = useSwimHintStore((state) => state.hint);
  const clear = useSwimHintStore((state) => state.clear);
  useEffect(() => {
    if (hint === undefined) return;
    const left = Math.max(0, hint.shownAt + SWIM_HINT_SHOW_MS - performance.now());
    const timer = window.setTimeout(() => {
      clear(hint.shownAt);
    }, left);
    return () => {
      window.clearTimeout(timer);
    };
  }, [hint, clear]);
  return (
    <div className="dp-edge-hint-live" role="status" aria-live="polite">
      {hint === undefined ? null : (
        <p className="dp-edge-hint dp-slab dp-slab--md dp-stone--slate dp-on-slate">{hint.text}</p>
      )}
    </div>
  );
}
