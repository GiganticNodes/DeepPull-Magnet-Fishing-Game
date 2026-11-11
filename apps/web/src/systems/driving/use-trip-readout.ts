import { useEffect, useState } from 'react';

import { useWorldStore, worldChainTime } from '../../state/world-store.ts';
import { tripReadout, vehicleTelemetry, type TripReadout } from './telemetry.ts';

/** How often the screens look at the vehicle. */
const READOUT_INTERVAL_MS = 250;
/** Distances change the readout in steps of this many meters, so that it renders rarely. */
const READOUT_STEP_METERS = 10;

function readNow(): TripReadout {
  return tripReadout(useWorldStore.getState().trip, vehicleTelemetry, worldChainTime());
}

function sameReadout(a: TripReadout, b: TripReadout): boolean {
  return (
    a.total === b.total &&
    Math.round(a.covered / READOUT_STEP_METERS) === Math.round(b.covered / READOUT_STEP_METERS) &&
    a.rescue === b.rescue &&
    a.present === b.present
  );
}

/**
 * The progress of the trip under way, read from the vehicle a few times per second outside
 * the frame loop. It renders only when a value the player sees has changed.
 */
export function useTripReadout(): TripReadout {
  const [readout, setReadout] = useState(readNow);
  useEffect(() => {
    const timer = setInterval(() => {
      const next = readNow();
      setReadout((current) => (sameReadout(current, next) ? current : next));
    }, READOUT_INTERVAL_MS);
    return () => {
      clearInterval(timer);
    };
  }, []);
  return readout;
}
