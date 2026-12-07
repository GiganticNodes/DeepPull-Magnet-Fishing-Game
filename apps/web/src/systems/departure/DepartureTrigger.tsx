import { useDepartureTrip } from './use-departure-trip.ts';

/** The departure trigger (`use-departure-trip.ts`, ADR 0018), mounted once on the game board. */
export function DepartureTrigger() {
  useDepartureTrip();
  return null;
}
