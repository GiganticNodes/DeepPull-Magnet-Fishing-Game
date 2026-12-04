import type { LocationId } from '@deeppull/game-data';
import { create } from 'zustand';

import { nextEdgeHint, type EdgeHint } from '../systems/player/edge-hint.ts';

/**
 * The hint up now at the closed edge of a place (`systems/player/edge-hint.ts`): the walk notes
 * each stop at an edge, the HUD shows the hint and clears it when its time is up.
 */

interface EdgeHintState {
  readonly hint: EdgeHint | undefined;
  readonly clear: (shownAt: number) => void;
}

/** When each place's hint last showed. */
const lastShown = new Map<LocationId, number>();

export const useEdgeHintStore = create<EdgeHintState>((set, get) => ({
  hint: undefined,
  clear(shownAt) {
    if (get().hint?.shownAt === shownAt) set({ hint: undefined });
  },
}));

/** Called by the walk each step it stops at the closed edge of `place`; cheap when throttled. */
export function noteClosedEdge(place: LocationId, now: number): void {
  const current = useEdgeHintStore.getState().hint;
  const next = nextEdgeHint(current, lastShown, place, now);
  if (next === current || next === undefined) return;
  lastShown.set(place, next.shownAt);
  useEdgeHintStore.setState({ hint: next });
}

/** Forgets every hint, for tests. */
export function resetEdgeHints(): void {
  lastShown.clear();
  useEdgeHintStore.setState({ hint: undefined });
}
