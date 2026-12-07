import { create } from 'zustand';

/**
 * When the driver may get out with the vehicle key (F), and the "Get out" prompt that says so.
 * Presentation only: getting out never touches the chain.
 */

/** A press of the vehicle key this soon after getting in is the same press: it does not get out. */
export const LEAVE_GUARD_MS = 400;

/** The player gets out only of a vehicle that has (nearly) stopped, m/s. */
export const LEAVE_SPEED = 1;

/** What getting out depends on. */
export interface LeaveState {
  /** The player sits at the wheel. */
  readonly driving: boolean;
  /** A trip is under way: the route carries the vehicle until it arrives. */
  readonly onTrip: boolean;
  /** Getting in or out plays now. */
  readonly boarding: boolean;
  /** The vehicle's speed, m/s, either way. */
  readonly speed: number;
  /** Milliseconds since the player took the wheel. */
  readonly sinceDrivingMs: number;
}

/** True when the vehicle key gets the driver out now. */
export function canLeave(state: LeaveState): boolean {
  return (
    state.driving &&
    !state.onTrip &&
    !state.boarding &&
    state.sinceDrivingMs >= LEAVE_GUARD_MS &&
    Math.abs(state.speed) <= LEAVE_SPEED
  );
}

/** The label of the prompt at the wheel while the vehicle stands still. */
export const GET_OUT_LABEL = 'Get out';

interface LeaveOfferState {
  /** True while the "Get out" prompt shows. */
  readonly offered: boolean;
  /** Writes only on a change, so the frame loop may call it every frame. */
  readonly setOffered: (offered: boolean) => void;
}

export const useLeaveOfferStore = create<LeaveOfferState>()((set, get) => ({
  offered: false,
  setOffered(offered) {
    if (get().offered !== offered) set({ offered });
  },
}));
