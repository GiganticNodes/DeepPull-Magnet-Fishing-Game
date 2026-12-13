import { seasonPhase } from '@deeppull/fhe-client';
import { lakeById, type LocationId } from '@deeppull/game-data';
import { useEffect, useRef } from 'react';

import { useGame } from '../../app/GameContext.tsx';
import { usePlay } from '../../app/PlayContext.tsx';
import { describeFailure } from '../../chain/errors.ts';
import { isBusy, runTransaction } from '../../chain/transaction-machine.ts';
import { usePlayerRefresh } from '../../chain/use-player.ts';
import { useTransactionMachine } from '../../chain/use-transaction.ts';
import { playerState } from '../../entities/player/player-state.ts';
import { isAnyRunning, useActivityStore } from '../../state/activity-store.ts';
import { showPlaceHint } from '../../state/edge-hint-store.ts';
import { worldChainTime, useWorldStore } from '../../state/world-store.ts';
import { vehicleTelemetry } from '../driving/telemetry.ts';
import { useDriveStore } from '../driving/drive-store.ts';
import { fastTravelRunning } from '../../state/fast-travel-store.ts';
import { useFishingStore } from '../fishing/fishing-store.ts';
import { locationOf, vehicleOf } from '../travel.ts';
import {
  resetIntent,
  startIntent,
  stepIntent,
  type DepartureIntent,
  type DepartureSample,
} from './departure-intent.ts';
import { departureToSend, noteFailure, type SendFailure } from './departure-send.ts';
import { holdUnsureTrip, tripMayLand } from './unsure-trip.ts';

/** Looks at the player this often, in milliseconds. */
const SAMPLE_MS = 200;

/** Where the player is now: the vehicle at the wheel, the figure on foot. */
function sampleNow(): DepartureSample | undefined {
  const world = useWorldStore.getState();
  const at = performance.now() / 1_000;
  if (world.mode === 'driving') {
    if (!vehicleTelemetry.present) return undefined;
    return { x: vehicleTelemetry.x, z: vehicleTelemetry.z, at, mover: 'drive' };
  }
  if (!playerState.onFoot) return undefined;
  return { x: playerState.x, z: playerState.z, at, mover: 'walk' };
}

function placeName(place: LocationId): string {
  return place === 0 ? 'Town' : lakeById(place).name;
}

/**
 * The departure trigger (ADR 0018, PRD 8.3): sends the normal `travel` transaction when the
 * player drives or walks off toward a place, with the session key and no popup, so the chain's
 * minimum travel time runs during the drive and the player can fish (or use a counter) as soon
 * as it arrives. The world keeps everyone where they are (`hereRequest` with the origin `road`):
 * the area changes to the destination at the chain's arrival. Mounted once on the game board.
 */
export function useDepartureTrip(): void {
  const { client, instance } = useGame();
  const { account, profile } = usePlay();
  const refresh = usePlayerRefresh();
  const travelTx = useTransactionMachine();
  const latest = useRef({ profile, client, account, refresh, instance });
  latest.current = { profile, client, account, refresh, instance };

  const location = locationOf(profile);
  const arrivalTime = Number(profile.arrivalTime);
  /** The intent, and the place this trigger last sent a trip to (undefined once on chain). */
  const intent = useRef<DepartureIntent | undefined>(undefined);
  const sentTo = useRef<LocationId | undefined>(undefined);
  const failure = useRef<SendFailure | undefined>(undefined);

  // The chain moved the player by another way, or at the first look: the desire follows it. A
  // trip this trigger sent keeps the desire, which may have moved on meanwhile (a U-turn).
  useEffect(() => {
    if (sentTo.current === location) {
      sentTo.current = undefined;
      return;
    }
    if (intent.current !== undefined) intent.current = resetIntent(intent.current, location);
  }, [location, arrivalTime]);

  useEffect(() => {
    const send = async (to: LocationId): Promise<void> => {
      const { profile: now, client: game, account: key, refresh: reread } = latest.current;
      const vehicleClass = vehicleOf(now);
      sentTo.current = to;
      useWorldStore.getState().setHereRequest(to, 'road');
      const outcome = await runTransaction(travelTx.machine, {
        action: 'travel',
        submit: () => game.write(key, 'travel', [to, vehicleClass]),
        confirm: (hash) => game.confirm(hash),
        describeFailure,
      });
      // Sent, but no answer in time: it may still land. The player stays where it is (no jump
      // onto the road) until the chain decides (`unsure-trip.ts`).
      const sent = travelTx.machine.getState();
      if (!outcome.ok && tripMayLand(sent) && sent.hash !== undefined) {
        const hash = sent.hash;
        const landed = await holdUnsureTrip(to, () =>
          game.publicClient.getTransactionReceipt({ hash }).catch(() => undefined),
        );
        if (landed) {
          failure.current = undefined;
          await reread();
          return;
        }
      }
      if (!outcome.ok) {
        sentTo.current = undefined;
        if (useWorldStore.getState().hereRequest === to) {
          useWorldStore.getState().setHereRequest(undefined);
        }
        failure.current = noteFailure(failure.current, to, worldChainTime());
        const reason = travelTx.machine.getState().failure;
        showPlaceHint(
          to,
          `The trip to ${placeName(to)} did not start. ${reason?.message ?? ''}`.trim(),
          performance.now(),
        );
      } else {
        failure.current = undefined;
      }
      await reread();
    };

    const timer = window.setInterval(() => {
      const sample = sampleNow();
      if (sample === undefined) return;
      const { profile: player, instance: season } = latest.current;
      const chainPlace = locationOf(player);
      const current =
        intent.current === undefined
          ? startIntent(chainPlace, sample)
          : stepIntent(intent.current, sample, chainPlace);
      if (current.desire !== intent.current?.desire && failure.current?.to !== current.desire) {
        failure.current = undefined;
      }
      intent.current = current;

      const world = useWorldStore.getState();
      const now = worldChainTime();
      const busy =
        isBusy(travelTx.machine.getState()) ||
        // Any chain action of the player on its way: one transaction at a time per session key.
        isAnyRunning(useActivityStore.getState().activities) ||
        world.trip !== undefined ||
        world.area === 'road' ||
        world.hereRequest !== undefined ||
        world.hereTrip !== undefined ||
        useDriveStore.getState().departure !== undefined ||
        useDriveStore.getState().autoDrive ||
        fastTravelRunning() ||
        useFishingStore.getState().lakeId !== undefined;
      const to = departureToSend({
        desire: current.desire,
        traveler: player,
        arrivalTime: Number(player.arrivalTime),
        now,
        ended: seasonPhase(season, now) === 'ended',
        busy,
        failure: failure.current,
      });
      if (to !== undefined) void send(to);
    }, SAMPLE_MS);
    return () => {
      window.clearInterval(timer);
    };
  }, [travelTx.machine]);
}
