import { useEffect, useState } from 'react';

import { playerState } from '../../entities/player/player-state.ts';
import { useWorldStore } from '../../state/world-store.ts';
import { heardArea } from '../audio/heard-place.ts';
import { vehicleTelemetry } from '../driving/telemetry.ts';
import type { WorldArea } from '../world-sync.ts';

/** How often the place the player stands in is looked at again, in milliseconds. */
const LOOK_MS = 250;

/** The place the player stands in now: on foot, or at the wheel; the chain's place before both. */
export function standingAreaNow(): WorldArea {
  const world = useWorldStore.getState();
  return heardArea(
    world.area,
    world.mode,
    { present: playerState.onFoot, x: playerState.x, z: playerState.z },
    vehicleTelemetry,
  );
}

/**
 * The place the player actually stands in, looked at four times a second (no frame callback):
 * Town, a lake's area, or the road between. The chain's place still decides what the counters
 * and the fishing do; this only keeps the dock from offering what is not here (fishing at a lake
 * the player stands far away from).
 */
export function useStandingArea(): WorldArea {
  const [area, setArea] = useState<WorldArea>(standingAreaNow);
  useEffect(() => {
    const timer = window.setInterval(() => {
      setArea(standingAreaNow());
    }, LOOK_MS);
    return () => {
      window.clearInterval(timer);
    };
  }, []);
  return area;
}
