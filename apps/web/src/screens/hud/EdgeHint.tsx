import './edge-hint.css';

import { useEffect } from 'react';

import { useEdgeHintStore } from '../../state/edge-hint-store.ts';
import { EDGE_HINT_SHOW_MS } from '../../systems/player/edge-hint.ts';

/**
 * The hint the walk raises when it stops at the closed area of a place the player has not
 * traveled to (`systems/player/edge-hint.ts`), or a talk raises at a counter that stays shut
 * (`systems/interaction/counter-access.ts`): one line for a few seconds, read out politely.
 */
export function EdgeHint() {
  const hint = useEdgeHintStore((state) => state.hint);
  const clear = useEdgeHintStore((state) => state.clear);
  useEffect(() => {
    if (hint === undefined) return;
    const left = Math.max(0, hint.shownAt + (hint.holdMs ?? EDGE_HINT_SHOW_MS) - performance.now());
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
