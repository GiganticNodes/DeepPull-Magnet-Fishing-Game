import { useEffect } from 'react';

import { useEngine } from '../../engine/host/engine-context.ts';
import { usePlayerStore } from '../../state/player-store.ts';
import { useFishingStore } from '../../systems/fishing/fishing-store.ts';
import { shoreSpotNow, useShoreStore } from '../../systems/fishing/shore-watch.ts';
import { spotPressLake, trackWorldClick } from '../../systems/fishing/spot-throw.ts';

/** Asks the fishing director to start fishing when the press means it (`spotPressLake`). */
function pressAtSpot(): void {
  const fishing = useFishingStore.getState();
  const lakeId = spotPressLake({
    shore: useShoreStore.getState().focus,
    fishingLake: fishing.lakeId,
    panelOpen: usePlayerStore.getState().panel !== undefined,
  });
  if (lakeId === undefined) return;
  const spot = shoreSpotNow();
  fishing.requestEntry(lakeId, spot?.lakeId === lakeId ? spot.stance : undefined);
}

/**
 * While the player does not fish: a left click on the world at a lake's own fishing spot starts
 * fishing there, as the fish key does (bug 51). Space is not read here: until the player fishes
 * it jumps, also at a spot (bug 137, `systems/input/space-key.ts`). Mount it inside the world,
 * where the canvas is.
 */
export function SpotThrow() {
  const { canvas } = useEngine();

  useEffect(() => trackWorldClick(canvas, window, pressAtSpot), [canvas]);

  return null;
}
