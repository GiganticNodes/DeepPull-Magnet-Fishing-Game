import { DIALOGUE, mechanicFamilyOf, missionsForDay, type CharacterId } from '@deeppull/game-data';
import { useEffect, useRef } from 'react';

import { usePlay } from '../../app/PlayContext.tsx';
import { useExhibits } from '../../chain/ExhibitProvider.tsx';
import { usePurchases } from '../../chain/PurchaseProvider.tsx';
import { useChainNow } from '../../chain/use-chain-now.ts';
import { useRecordBook } from '../../chain/use-record-book.ts';
import { missionDay } from '../../knowledge/missions.ts';
import type { Whereabouts } from '../../screens/panels.ts';
import { useActivityStore } from '../../state/activity-store.ts';
import { showPlaceHint } from '../../state/edge-hint-store.ts';
import { usePlayerStore } from '../../state/player-store.ts';
import { useSaleStore } from '../../state/sale-store.ts';
import { useWorldStore, type Trip } from '../../state/world-store.ts';
import { emitSound } from '../audio/sound-bus.ts';
import { tankShare } from '../shop-offers.ts';
import { vehicleOf } from '../travel.ts';
import { useTutorialStore } from '../tutorial/tutorial-store.ts';
import { useConversationStore } from './conversation.ts';
import { counterAccess } from './counter-access.ts';
import { useSubtitleStore } from './subtitles.ts';
import { townArrivingLine, townTripStartedLine } from './town-trip.ts';
import { useTownTrip } from './use-town-trip.ts';
import {
  EMPTY_TALK_MEMORY,
  LOW_FUEL_SHARE,
  bestTierSold,
  completesTierSet,
  openingLine,
  registeredCodes,
  type Holds,
} from './talk.ts';

/** The action name of a mission claim in the transaction machine (the notice board). */
const CLAIM_ACTION = 'claimMission';

/**
 * Answers the talk requests of the characters: the counter opens, and the character says its
 * line. A counter that does not work where the chain puts the player (another place, a trip
 * under way, the season over) stays shut, and the HUD says why (`counter-access.ts`); while the
 * chain has the player at another place, the press starts the trip to Town right there
 * (`use-town-trip.ts`). The angler repeats the open tutorial step, or gives the next tip. Mount
 * it once.
 */
export function useTalkRequests(where: Whereabouts): void {
  const { location, onTheRoad, ended } = where;
  const { profile } = usePlay();
  const now = useChainNow();
  const request = useConversationStore((state) => state.request);
  const openPanel = usePlayerStore((state) => state.openPanel);
  const memory = useRef(EMPTY_TALK_MEMORY);
  const answered = useRef(0);
  const townTrip = useTownTrip();
  const startTownTrip = townTrip.start;
  const awaitTownArrival = townTrip.awaitArrival;
  const tripRef = useRef(townTrip.offer);
  tripRef.current = townTrip.offer;

  useEffect(() => {
    if (request === undefined || request.serial === answered.current) return;
    answered.current = request.serial;
    const access = counterAccess(request.id, { location, onTheRoad, ended });
    const trip = tripRef.current;
    if (access.kind === 'open') openPanel(access.panel);
    else if (access.kind === 'closed' && access.reason === 'away' && trip.kind === 'trip') {
      // One press makes the trip official: the counters open once it arrives.
      startTownTrip(request.id);
      showPlaceHint(0, townTripStartedLine(trip.seconds), performance.now());
    } else if (access.kind === 'closed' && access.reason === 'away' && trip.kind === 'blocked') {
      startTownTrip(request.id);
    } else if (access.kind === 'closed' && access.reason === 'traveling' && trip.kind === 'setup') {
      // The trip to Town runs already: the counter asked for opens by itself on arrival.
      awaitTownArrival(request.id);
      showPlaceHint(0, townArrivingLine(trip.arrivalTime - now), performance.now());
    } else if (access.kind === 'closed') showPlaceHint(0, access.hint, performance.now());
    if (request.id === 'angler' && useTutorialStore.getState().replay() !== undefined) return;
    const line = openingLine(
      request.id,
      {
        sales: profile.sales,
        tankShare: tankShare(profile, vehicleOf(profile)),
        missionIds: missionsForDay(missionDay(now)),
      },
      memory.current,
    );
    memory.current = line.memory;
    useSubtitleStore.getState().say([{ speaker: request.id, text: line.text, hold: false }], 'now');
  }, [
    request,
    profile,
    now,
    openPanel,
    location,
    onTheRoad,
    ended,
    startTownTrip,
    awaitTownArrival,
  ]);
}

function say(speaker: CharacterId, text: string): void {
  useSubtitleStore.getState().say([{ speaker, text, hold: false }], 'now');
}

/**
 * The characters react to what the player just did in Town: the merchant to a sale, the
 * mechanic to an upgrade, the curator to a registration, the kid to a claimed mission, and the
 * fuel attendant to a tow home. Only moves of this visit count; mount it once.
 */
export function useTownReactions(): void {
  const { profile } = usePlay();
  const book = useRecordBook();
  const purchases = usePurchases();
  const exhibits = useExhibits();

  // The reactions read the records as they are when the move lands.
  const records = useRef(book.records);
  useEffect(() => {
    records.current = book.records;
  }, [book.records]);

  // A sale raises the sales counter, and the cargo epoch of a hold sold whole; the merchant
  // screen notes the records it sold on their own (`state/sale-store.ts`).
  const lastHolds = useRef<{ readonly sales: number; readonly holds: Holds } | undefined>(
    undefined,
  );
  useEffect(() => {
    const previous = lastHolds.current;
    lastHolds.current = { sales: profile.sales, holds: { cargoEpoch: profile.cargoEpoch } };
    if (previous === undefined || profile.sales <= previous.sales) return;
    const itemsSold = new Set(useSaleStore.getState().takeItemsSold());
    const tier = bestTierSold(records.current, previous.holds, profile, itemsSold);
    if (tier !== undefined) say('merchant', DIALOGUE.merchant.tierSold[tier]);
  }, [profile]);

  const lastPurchase = useRef(purchases.last);
  useEffect(() => {
    if (purchases.last === lastPurchase.current) return;
    lastPurchase.current = purchases.last;
    if (purchases.last?.paid !== true) return;
    const family = mechanicFamilyOf(purchases.last.sku);
    if (family !== undefined) say('mechanic', DIALOGUE.mechanic.upgrade[family]);
  }, [purchases.last]);

  const lastExhibit = useRef(exhibits.last);
  useEffect(() => {
    const result = exhibits.last;
    if (result === lastExhibit.current) return;
    lastExhibit.current = result;
    if (result?.award === undefined) return;
    if (result.award.firstDiscovery) {
      say('curator', DIALOGUE.curator.firstDiscovery);
      emitSound('plaque-fanfare', { delay: 0.6 });
    }
    if (completesTierSet(registeredCodes(records.current, result.recordId), result.code)) {
      say('curator', DIALOGUE.curator.setCompleted);
      emitSound('set-complete', { delay: result.award.firstDiscovery ? 2.4 : 0.6 });
    }
  }, [exhibits.last]);

  // The dashboard chimes once when a trip leaves the tank under a quarter (fuel is public).
  const lastTank = useRef<{ readonly vehicle: number; readonly share: number } | undefined>(
    undefined,
  );
  useEffect(() => {
    const vehicle = vehicleOf(profile);
    const share = tankShare(profile, vehicle);
    const before = lastTank.current;
    lastTank.current = { vehicle, share };
    // Same vehicle only: changing vehicles is not a trip that burned fuel.
    if (before?.vehicle !== vehicle || before.share < LOW_FUEL_SHARE) return;
    if (share < LOW_FUEL_SHARE) emitSound('low-fuel-chime');
  }, [profile]);

  // The tow truck brings the player home: the trip ends in Town.
  useEffect(() => {
    let towing: Trip | undefined;
    return useWorldStore.subscribe((state) => {
      if (state.trip?.tow === true) towing = state.trip;
      else if (towing !== undefined && state.trip === undefined) {
        towing = undefined;
        if (state.area === 0) say('fuelAttendant', DIALOGUE.fuelAttendant.tow);
      }
    });
  }, []);

  // A claim on the notice board finishes as an action of the transaction machine.
  useEffect(() => {
    const seen = new Set<string>();
    for (const activity of useActivityStore.getState().activities) {
      if (activity.phase === 'done') seen.add(`${activity.id}:${activity.since}`);
    }
    return useActivityStore.subscribe((state) => {
      for (const activity of state.activities) {
        if (activity.action !== CLAIM_ACTION || activity.phase !== 'done') continue;
        const key = `${activity.id}:${activity.since}`;
        if (seen.has(key)) continue;
        seen.add(key);
        say('kid', DIALOGUE.kid.claim);
      }
    });
  }, []);
}
