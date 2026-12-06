import { create } from 'zustand';

import type { FastTravelPhase } from '../systems/fast-travel/fast-travel.ts';
import type { TravelPostId } from '../systems/fast-travel/travel-posts.ts';

/**
 * The fast travel under way (ADR 0011): which post it leads to, its step, and the arrival time
 * the chain stored for its trip. The map asks for a fast travel here (`request`); the director
 * (`systems/fast-travel/use-fast-travel.ts`) takes the request and runs it; the dark screen and
 * the world's arrival gate read the step. Public facts and presentation state only.
 */
interface FastTravelStoreState {
  /** The post the player asked to travel to, until the director takes the request. */
  readonly requested: TravelPostId | undefined;
  /** The post of the fast travel under way. */
  readonly post: TravelPostId | undefined;
  readonly phase: FastTravelPhase;
  /** When the chain lets the player act at the destination of the trip, chain seconds. */
  readonly arrivalTime: number | undefined;
  /** When the travel time began on the dark screen, chain seconds: for its progress bar. */
  readonly departedAt: number | undefined;
  /** Set by the world once the destination has loaded during `arriving`. */
  readonly settled: boolean;
  readonly request: (post: TravelPostId) => void;
  /** Takes the pending request, once. */
  readonly take: () => TravelPostId | undefined;
}

export const useFastTravelStore = create<FastTravelStoreState>()((set, get) => ({
  requested: undefined,
  post: undefined,
  phase: 'idle',
  arrivalTime: undefined,
  departedAt: undefined,
  settled: false,
  request(post) {
    set({ requested: post });
  },
  take() {
    const { requested } = get();
    if (requested !== undefined) set({ requested: undefined });
    return requested;
  },
}));

/** True while a fast travel runs: the dark screen is up or clearing. */
export function fastTravelRunning(): boolean {
  return useFastTravelStore.getState().phase !== 'idle';
}
