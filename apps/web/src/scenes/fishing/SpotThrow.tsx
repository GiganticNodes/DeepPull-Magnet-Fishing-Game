import { useEffect, useRef } from 'react';

import { useEngine, useFrame } from '../../engine/host/engine-context.ts';
import { usePlayerStore } from '../../state/player-store.ts';
import { useFishingStore } from '../../systems/fishing/fishing-store.ts';
import { spotPressLake, trackWorldClick } from '../../systems/fishing/spot-throw.ts';
import { isHeld } from '../../systems/input/input.ts';
import { useInteractionStore } from '../../systems/interaction/registry.ts';

/** Asks the fishing director to start fishing when the press means it (`spotPressLake`). */
function pressAtSpot(): void {
  const fishing = useFishingStore.getState();
  const lakeId = spotPressLake({
    focusedId: useInteractionStore.getState().focused?.id,
    fishingLake: fishing.lakeId,
    panelOpen: usePlayerStore.getState().panel !== undefined,
  });
  if (lakeId !== undefined) fishing.requestEntry(lakeId);
}

/**
 * While the player does not fish: the throw key (Space) held down, or a left click on the world,
 * at a lake's fishing spot starts fishing there, as E and F do (bug 51). Mount it inside the
 * world, where the canvas and the frame loop are.
 */
export function SpotThrow() {
  const { canvas } = useEngine();
  /** True while the throw key was down last frame: only a fresh press counts. */
  const wasHeld = useRef(true);

  useEffect(() => trackWorldClick(canvas, window, pressAtSpot), [canvas]);

  useFrame(() => {
    const held = isHeld('throw');
    if (held && !wasHeld.current) pressAtSpot();
    wasHeld.current = held;
  });

  return null;
}
