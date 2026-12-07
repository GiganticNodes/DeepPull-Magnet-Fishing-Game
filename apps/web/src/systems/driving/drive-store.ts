import type { LocationId } from '@deeppull/game-data';
import { create } from 'zustand';

import { usePlayerStore } from '../../state/player-store.ts';
import { useWorldStore, type WorldArea } from '../../state/world-store.ts';
import {
  arrivalPanel,
  arrivalPanelOf,
  autoDriveAtStart,
  sameTrip,
  type ArrivalPromise,
} from './map-trip.ts';
import type { Departure } from './trip-machine.ts';

/**
 * What the driving system keeps besides the world store: the departure the map asked the
 * chain for, the "Drive for me" toggle, the counter the map promised at the destination, and
 * the presses of "Back on the road". Public facts and presentation only. The world reads it
 * with `getState()` inside the physics step. The rules of a map trip are in `map-trip.ts`.
 */

export type DepartureRequest = Omit<Departure, 'id'>;

export interface DriveState {
  /** The trip the map has sent and the world does not show yet. */
  readonly departure: Departure | undefined;
  /**
   * "Drive for me": the vehicle follows the road at the normal pace. On as a trip appears on the
   * road (a tow drives itself), off when it ends or when the player takes the wheel.
   */
  readonly autoDrive: boolean;
  /** The counter that opens when the map's trip arrives, until it does. */
  readonly arrival: ArrivalPromise | undefined;
  /** Counts the presses of "Back on the road"; the vehicle acts on each new value. */
  readonly rescues: number;
  /**
   * The map is about to send `travel` or `towToTown`: the vehicle waits at the start of the
   * route until the world shows the trip, and the counter of the destination opens on arrival.
   *
   * @returns The id to settle the departure with.
   */
  readonly beginDeparture: (request: DepartureRequest) => number;
  /** The transaction failed: the vehicle goes back where it stood. Ignores an older id. */
  readonly cancelDeparture: (id: number) => void;
  readonly setAutoDrive: (on: boolean) => void;
  readonly requestRescue: () => void;
  readonly reset: () => void;
}

let nextDepartureId = 1;

export const useDriveStore = create<DriveState>()((set, get) => ({
  departure: undefined,
  autoDrive: false,
  arrival: undefined,
  rescues: 0,
  beginDeparture(request) {
    const id = nextDepartureId;
    nextDepartureId += 1;
    set({
      departure: { ...request, id },
      arrival: { to: request.to, panel: arrivalPanelOf(request.to) },
    });
    return id;
  },
  cancelDeparture(id) {
    if (get().departure?.id === id) set({ departure: undefined, arrival: undefined });
  },
  setAutoDrive(autoDrive) {
    set({ autoDrive });
  },
  requestRescue() {
    set({ rescues: get().rescues + 1 });
  },
  reset() {
    set({ departure: undefined, autoDrive: false, arrival: undefined });
  },
}));

/**
 * Sets off: the vehicle waits at the start of the route while `send` runs the transaction
 * (`travel` or `towToTown`), and goes back where it stood if it fails. On success the
 * departure lasts until the world shows the mined trip. Nothing here sends anything: `send`
 * is the map's own transaction.
 */
export async function setOff<TOutcome extends { readonly ok: boolean }>(
  request: DepartureRequest,
  send: () => Promise<TOutcome>,
): Promise<TOutcome> {
  const id = useDriveStore.getState().beginDeparture(request);
  const outcome = await send();
  if (!outcome.ok) useDriveStore.getState().cancelDeparture(id);
  return outcome;
}

// A departure ends when the world shows a trip: the vehicle has its trip and needs the
// departure no longer. A new trip on the road starts with "Drive for me" on, so a trip nobody
// steers still reaches its landing (bug 146: the vehicle waited at the start of the route for
// good, and the world never showed the arrival). The end of a trip turns it off again and opens
// the counter the map promised there. When the world forgets the player (another wallet), so
// does the driving system: `settled` returns to undefined only on `reset()` of the world store.
useWorldStore.subscribe((state, previous) => {
  const drive = useDriveStore.getState();
  if (state.settled === undefined && previous.settled !== undefined) {
    drive.reset();
    return;
  }
  const trip = state.trip;
  if (trip !== undefined && !sameTrip(trip, previous.trip)) {
    useDriveStore.setState({ departure: undefined, autoDrive: autoDriveAtStart(trip) });
  } else if (trip !== undefined && trip !== previous.trip && drive.departure !== undefined) {
    useDriveStore.setState({ departure: undefined });
  }
  if (trip === undefined && previous.trip !== undefined) arrive(previous.trip.to, state.area);
});

/** The trip to `to` ended with the world showing `area`. */
function arrive(to: LocationId, area: WorldArea): void {
  const { arrival } = useDriveStore.getState();
  useDriveStore.setState({
    autoDrive: false,
    arrival: arrival?.to === to ? undefined : arrival,
  });
  const panel = arrivalPanel(arrival, area, usePlayerStore.getState().panel);
  if (panel !== undefined) usePlayerStore.getState().openPanel(panel);
}
