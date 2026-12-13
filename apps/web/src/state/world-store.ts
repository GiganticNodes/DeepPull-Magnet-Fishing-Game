import type { LocationId, ToolClass } from '@deeppull/game-data';
import { useQueryClient } from '@tanstack/react-query';
import { useEffect } from 'react';
import { create } from 'zustand';

import { useGame } from '../app/GameContext.tsx';
import { usePlay } from '../app/PlayContext.tsx';
import { CHAIN_CLOCK_QUERY_KEY, useChainNow } from '../chain/use-chain-now.ts';
import { playerQueryKey } from '../chain/use-player.ts';
import { useTripStart } from '../chain/use-trip-start.ts';
import type { ChainClock } from '../lib/time.ts';
import { lowerOf, type Quality } from '../systems/quality.ts';
import { locationOf, vehicleOf } from '../systems/travel.ts';
import {
  INITIAL_WORLD_VIEW,
  newestFacts,
  nextTripMark,
  syncWorld,
  type ArrivalGate,
  type ChainFacts,
  type TripMark,
  type TripStart,
  type WorldFocus,
  type WorldMode,
  type WorldView,
} from '../systems/world-sync.ts';
import { useSettingsStore } from './settings-store.ts';

export type { ArrivalGate, Trip, WorldArea, WorldFocus, WorldMode } from '../systems/world-sync.ts';

/** Who asked for a trip that keeps the player where it is (`hereRequest`). */
export type HereOrigin = 'spot' | 'road';

/**
 * What the 3D world shows: where the player is, on foot or at the wheel, the trip under way,
 * what the camera attends to, and how richly the world renders. It follows the public profile
 * and the chain clock (`useWorldSync`) and holds public facts and presentation state only:
 * no confidential value ever enters this store.
 *
 * Scenes read it with `getState()` inside `useFrame` for anything that changes often, and
 * subscribe only to values that change rarely (`mode`, `area`, `focus`, `quality`).
 */
export interface WorldState extends WorldView {
  /** What the camera attends to. `GameBoard` sets it from the open panel. */
  readonly focus: WorldFocus;
  /** The preset the world renders at now: the setting, or lower while frames drop. */
  readonly quality: Quality;
  /** The vehicle the chain says the player drives. */
  readonly vehicleClass: ToolClass;
  /** Seconds to add to `Date.now() / 1000` to get the chain time. See `worldChainTime`. */
  readonly chainOffset: number;
  /** The public equipped cosmetics word of the profile: what the player's figure wears. */
  readonly cosmeticsEquipped: bigint;
  /** Who decides when a trip ends in the world besides the chain. `chain` until a driving system sets it. */
  readonly arrivalGate: ArrivalGate;
  /**
   * True while the player drives the vehicle by hand (not "Drive for me", not a tow): an arrival
   * then keeps the driver at the wheel where the vehicle is (`syncWorld`, bug 140). Set by the
   * vehicle's physics step.
   */
  readonly handDriving: boolean;
  /**
   * The lake the player asked a trip to from its own shore (`systems/fishing/trip-here.ts`),
   * until the chain shows that trip: the world then keeps the player where it stands.
   */
  readonly hereRequest: LocationId | undefined;
  /**
   * Who asked for the trip of `hereRequest` and `hereTrip`: a shore, a counter, or a travel post
   * (`spot`), or the departure trigger as the player drives or walks off (`road`, ADR 0018). Only
   * a `spot` trip to Town shows the "Arriving in Town" line.
   */
  readonly hereOrigin: HereOrigin;
  /** The newest trip a profile read showed: an older read never undoes it (`newestFacts`). */
  readonly tripMark: TripMark | undefined;
  readonly setHereRequest: (lake: LocationId | undefined, origin?: HereOrigin) => void;
  /**
   * Takes a new look at the chain into account. Called by `useWorldSync` only.
   *
   * @param chainOffset Seconds from the browser clock to the chain clock.
   */
  readonly sync: (facts: ChainFacts, start: TripStart | undefined, chainOffset: number) => void;
  /** At the wheel or on foot, for the player's own moves in Town or at a lake. */
  readonly setMode: (mode: WorldMode) => void;
  readonly setFocus: (focus: WorldFocus) => void;
  /** Sets the preset the world renders at, never above the player's setting. */
  readonly setQuality: (quality: Quality) => void;
  readonly setArrivalGate: (gate: ArrivalGate) => void;
  readonly setHandDriving: (on: boolean) => void;
  /** Takes the equipped cosmetics word of the profile. Called by `useWorldSync` only. */
  readonly setCosmeticsEquipped: (word: bigint) => void;
  /** The vehicle reached the destination area of the trip under way. */
  readonly reachDestination: () => void;
  /** Forgets the player: the world starts over at the next sync. */
  readonly reset: () => void;
}

const settingsQuality = (): Quality => useSettingsStore.getState().quality;

export const useWorldStore = create<WorldState>()((set, get) => ({
  ...INITIAL_WORLD_VIEW,
  focus: 'free',
  quality: settingsQuality(),
  vehicleClass: 1,
  chainOffset: 0,
  cosmeticsEquipped: 0n,
  arrivalGate: 'chain',
  handDriving: false,
  hereRequest: undefined,
  hereOrigin: 'spot',
  tripMark: undefined,
  sync(read, start, offset) {
    const state = get();
    const facts = newestFacts(read, state.tripMark);
    const tripMark = nextTripMark(facts, state.tripMark);
    if (tripMark !== state.tripMark) set({ tripMark });
    const view = syncWorld(
      state,
      facts,
      state.arrivalGate,
      start,
      state.hereRequest,
      state.handDriving,
    );
    if (
      view === state ||
      (view.mode === state.mode &&
        view.area === state.area &&
        view.trip === state.trip &&
        view.settled === state.settled &&
        view.hereTrip === state.hereTrip)
    ) {
      if (state.vehicleClass !== facts.vehicleClass || state.chainOffset !== offset) {
        set({ vehicleClass: facts.vehicleClass, chainOffset: offset });
      }
      return;
    }
    set({
      mode: view.mode,
      area: view.area,
      trip: view.trip,
      settled: view.settled,
      hereTrip: view.hereTrip,
      // The shore trip the request asked for is on chain now, or already over: the request is
      // used up.
      hereRequest:
        view.hereTrip === undefined && view.area !== state.hereRequest
          ? state.hereRequest
          : undefined,
      vehicleClass: facts.vehicleClass,
      chainOffset: offset,
    });
  },
  setHereRequest(hereRequest, origin = 'spot') {
    set(hereRequest === undefined ? { hereRequest } : { hereRequest, hereOrigin: origin });
  },
  setMode(mode) {
    set({ mode });
  },
  setFocus(focus) {
    set({ focus });
  },
  setQuality(quality) {
    set({ quality: lowerOf(quality, settingsQuality()) });
  },
  setArrivalGate(arrivalGate) {
    set({ arrivalGate });
  },
  setHandDriving(handDriving) {
    if (get().handDriving !== handDriving) set({ handDriving });
  },
  setCosmeticsEquipped(cosmeticsEquipped) {
    if (get().cosmeticsEquipped !== cosmeticsEquipped) set({ cosmeticsEquipped });
  },
  reachDestination() {
    const { trip } = get();
    if (trip !== undefined && !trip.reached) set({ trip: { ...trip, reached: true } });
  },
  reset() {
    set({
      ...INITIAL_WORLD_VIEW,
      hereTrip: undefined,
      hereRequest: undefined,
      hereOrigin: 'spot',
      tripMark: undefined,
      handDriving: false,
      focus: 'free',
      vehicleClass: 1,
      chainOffset: 0,
      cosmeticsEquipped: 0n,
    });
  },
}));

// The world renders at the player's setting again whenever the setting changes.
useSettingsStore.subscribe((settings, previous) => {
  if (settings.quality !== previous.quality) useWorldStore.setState({ quality: settings.quality });
});

/**
 * The chain time now with sub second precision, for frame loops (a vehicle on the road between
 * two ticks of the chain clock). Reads the store without subscribing.
 */
export function worldChainTime(nowMs: number = Date.now()): number {
  return nowMs / 1_000 + useWorldStore.getState().chainOffset;
}

/**
 * Keeps the world on the place and trip the chain says. Mount it once, below the game board.
 * It reads the player's public profile and the chain clock every second, and, after a reload
 * mid trip, the player's events to learn where the trip began.
 */
export function useWorldSync(): void {
  const { instance } = useGame();
  const { wallet, profile } = usePlay();
  const queryClient = useQueryClient();
  const now = useChainNow();
  const trip = useWorldStore((state) => state.trip);
  const start = useTripStart(
    wallet,
    trip === undefined || trip.known ? undefined : { to: trip.to, arrivalTime: trip.arrivalTime },
  );

  const location = locationOf(profile);
  const vehicleClass = vehicleOf(profile);
  const arrivalTime = Number(profile.arrivalTime);
  // When the profile was read (browser time), and the offset the chain clock reading gives:
  // both change only when the chain is read again, so a quiet second writes nothing.
  const readAtMs = queryClient.getQueryState(playerQueryKey(instance.game, wallet))?.dataUpdatedAt;
  const clockOffset = queryClient.getQueryData<ChainClock>([
    CHAIN_CLOCK_QUERY_KEY,
    instance.chainId,
  ])?.offset;

  useEffect(() => {
    const offset = clockOffset ?? now - Math.floor(Date.now() / 1_000);
    // The start of a trip that the profile did not show yet is later than this.
    const observedAt =
      readAtMs === undefined ? now : Math.min(now, Math.floor(readAtMs / 1_000) + offset);
    useWorldStore
      .getState()
      .sync({ location, vehicleClass, arrivalTime, now, observedAt }, start, offset);
  }, [location, vehicleClass, arrivalTime, now, readAtMs, clockOffset, start]);

  const cosmeticsEquipped = profile.cosmeticsEquipped;
  useEffect(() => {
    useWorldStore.getState().setCosmeticsEquipped(cosmeticsEquipped);
  }, [cosmeticsEquipped]);

  useEffect(
    () => () => {
      useWorldStore.getState().reset();
    },
    [],
  );
}
