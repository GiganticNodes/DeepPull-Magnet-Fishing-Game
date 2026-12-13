import { useEffect } from 'react';

import { useActivityStore } from '../state/activity-store.ts';
import { useWorldStore } from '../state/world-store.ts';
import type { TripMark } from './world-sync.ts';

/**
 * Clears the travel chip once the chain shows the trip. A trip's transaction can stay "pending"
 * in the chip long after the profile shows the new trip (the receipt wait was slow, or the tab
 * slept), and the chip then said "Setting off" in Town while the player sold. Public facts only.
 */

/** True when a later profile read shows a new trip: `arrivalTime` only moves forward. */
export function tripMoved(previous: TripMark | undefined, next: TripMark | undefined): boolean {
  return previous !== undefined && next !== undefined && next.arrivalTime > previous.arrivalTime;
}

/** Settles the running trip entries of the chip whenever the world sees a new trip on chain. */
export function useTripSettle(): void {
  useEffect(
    () =>
      useWorldStore.subscribe((state, previous) => {
        if (tripMoved(previous.tripMark, state.tripMark)) {
          useActivityStore.getState().settleTrips(Date.now());
        }
      }),
    [],
  );
}
