import { create } from 'zustand';

import { useWorldStore } from '../../state/world-store.ts';
import type { Departure } from './trip-machine.ts';

/**
 * What the driving system keeps besides the world store: the departure the map asked the
 * chain for, the "Drive for me" toggle, and the presses of "Back on the road". Public facts
 * and presentation only. The world reads it with `getState()` inside the physics step.
 */

export type DepartureRequest = Omit<Departure, 'id'>;

export interface DriveState {
  /** The trip the map has sent and the world does not show yet. */
  readonly departure: Departure | undefined;
  /** "Drive for me": the vehicle follows the road at the normal pace. */
  readonly autoDrive: boolean;
  /** Counts the presses of "Back on the road"; the vehicle acts on each new value. */
  readonly rescues: number;
  /**
   * The map is about to send `travel` or `towToTown`: the vehicle waits at the start of the
   * route until the world shows the trip.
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
  rescues: 0,
  beginDeparture(request) {
    const id = nextDepartureId;
    nextDepartureId += 1;
    set({ departure: { ...request, id } });
    return id;
  },
  cancelDeparture(id) {
    if (get().departure?.id === id) set({ departure: undefined });
  },
  setAutoDrive(autoDrive) {
    set({ autoDrive });
  },
  requestRescue() {
    set({ rescues: get().rescues + 1 });
  },
  reset() {
    set({ departure: undefined, autoDrive: false });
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
// departure no longer. When the world forgets the player (another wallet), so does the
// driving system: `settled` returns to undefined only on `reset()` of the world store.
useWorldStore.subscribe((state, previous) => {
  const drive = useDriveStore.getState();
  if (state.settled === undefined && previous.settled !== undefined) {
    drive.reset();
    return;
  }
  if (state.trip !== undefined && state.trip !== previous.trip && drive.departure !== undefined) {
    useDriveStore.setState({ departure: undefined });
  }
});
