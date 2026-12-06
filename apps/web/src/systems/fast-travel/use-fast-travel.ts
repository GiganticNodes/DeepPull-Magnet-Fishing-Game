import { seasonPhase } from '@deeppull/fhe-client';
import { vehicleByClass, type LocationId } from '@deeppull/game-data';
import { useEffect, useRef } from 'react';

import { useGame } from '../../app/GameContext.tsx';
import { usePlay } from '../../app/PlayContext.tsx';
import { describeFailure } from '../../chain/errors.ts';
import { runTransaction } from '../../chain/transaction-machine.ts';
import { useChainNow } from '../../chain/use-chain-now.ts';
import { usePlayerRefresh } from '../../chain/use-player.ts';
import { useTransactionMachine } from '../../chain/use-transaction.ts';
import {
  playerState,
  requestSpawn,
  requestStandAgain,
} from '../../entities/player/player-state.ts';
import { closePanel } from '../../screens/panels.ts';
import { isAnyRunning, useActivityStore } from '../../state/activity-store.ts';
import { showPlaceHint } from '../../state/edge-hint-store.ts';
import { useFastTravelStore } from '../../state/fast-travel-store.ts';
import { useTravelPostStore } from '../../state/travel-post-store.ts';
import { useWorldStore, worldChainTime } from '../../state/world-store.ts';
import { isBoarding } from '../driving/boarding.ts';
import { requestVehiclePlacement } from '../driving/placement-request.ts';
import { onGround } from '../driving/route.ts';
import { vehicleTelemetry } from '../driving/telemetry.ts';
import { useFishingStore } from '../fishing/fishing-store.ts';
import type { SpotFacts } from '../fishing/trip-here.ts';
import { holdInput } from '../input/input.ts';
import { isSwimming } from '../player/water-state.ts';
import { locationOf, vehicleOf } from '../travel.ts';
import {
  fastTravelBlockedLine,
  fastTravelPlan,
  runFastTravel,
  type FastTravelHost,
  type FastTravelPlan,
  type FastTravelState,
} from './fast-travel.ts';
import { travelPostById, type TravelPost, type TravelPostId } from './travel-posts.ts';

/**
 * The fast travel director (ADR 0011), mounted once on the game board: it takes the map's
 * request (`useFastTravelStore.request`), decides what the trip is (`fastTravelPlan`), and runs
 * it (`runFastTravel`) against the chain, the world, and the dark screen. The only chain effect
 * is the normal `travel` transaction of the session key; the location is never set here.
 */

/** How long the player may take to stand up at the post, milliseconds. */
const STAND_TIMEOUT_MS = 6_000;
/** The player stands at the post once within this distance of it, meters. */
const STAND_REACH_METERS = 1.5;
/** How long the destination may take to load before the screen clears anyway, milliseconds. */
const SETTLE_TIMEOUT_MS = 25_000;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    window.setTimeout(resolve, ms);
  });
}

async function until(check: () => boolean, timeoutMs: number, stepMs = 100): Promise<boolean> {
  const end = performance.now() + timeoutMs;
  while (!check()) {
    if (performance.now() >= end) return false;
    await sleep(stepMs);
  }
  return true;
}

/** Where the player is now: on foot, or the vehicle while driving. */
function playerPlace(): { readonly x: number; readonly z: number } {
  return useWorldStore.getState().mode === 'driving'
    ? { x: vehicleTelemetry.x, z: vehicleTelemetry.z }
    : { x: playerState.x, z: playerState.z };
}

/** What the player is doing now, besides the chain. */
export function currentTravelState(post: TravelPost): FastTravelState {
  const world = useWorldStore.getState();
  const here = playerPlace();
  return {
    marked: useTravelPostStore.getState().marked.has(post.id),
    fishing: useFishingStore.getState().lakeId !== undefined || world.focus === 'fishing',
    swimming: isSwimming(),
    boarding: isBoarding(),
    pending:
      isAnyRunning(useActivityStore.getState().activities) ||
      useFastTravelStore.getState().phase !== 'idle',
    worldTrip: world.area === 'road' || world.trip !== undefined || world.hereTrip !== undefined,
    driving: world.mode === 'driving',
    vehicleSpeed: vehicleTelemetry.speed,
    distance: Math.hypot(here.x - post.arrival.x, here.z - post.arrival.z),
  };
}

/** Stands the player at the post, on foot, and parks the vehicle there. */
async function moveTo(post: TravelPost): Promise<boolean> {
  const { arrival } = post;
  requestSpawn({ x: arrival.x, z: arrival.z, heading: arrival.heading });
  const world = useWorldStore.getState();
  // On foot the rig stands up again in place; at the wheel the player gets out first.
  if (world.mode === 'onFoot') requestStandAgain();
  else world.setMode('onFoot');
  const stood = await until(
    () =>
      playerState.onFoot &&
      Math.hypot(playerState.x - arrival.x, playerState.z - arrival.z) < STAND_REACH_METERS,
    STAND_TIMEOUT_MS,
  );
  // The vehicle comes along, parked beside the road, once nobody sits in it.
  requestVehiclePlacement(onGround(post.parking));
  return stood;
}

/** The plan for a post now, from the chain facts and what the player is doing. */
export function planFor(id: TravelPostId, chain: SpotFacts): FastTravelPlan {
  const post = travelPostById(id);
  return fastTravelPlan(post, chain, currentTravelState(post));
}

export function useFastTravelDirector(): void {
  const { client, instance } = useGame();
  const { account, profile } = usePlay();
  const refresh = usePlayerRefresh();
  const now = useChainNow();
  const travelTx = useTransactionMachine();
  const requested = useFastTravelStore((state) => state.requested);
  const phase = useFastTravelStore((state) => state.phase);

  // The latest facts, for the runner's reads between renders.
  const latest = useRef({ profile, now, ended: false });
  latest.current = { profile, now, ended: seasonPhase(instance, now) === 'ended' };

  // No input reaches the world while the dark screen is up.
  useEffect(() => {
    if (phase === 'idle') return;
    closePanel();
    return holdInput();
  }, [phase]);

  useEffect(() => {
    if (requested === undefined) return;
    const id = useFastTravelStore.getState().take();
    if (id === undefined) return;
    const { profile: traveler, now: chainNow, ended } = latest.current;
    const facts: SpotFacts = {
      traveler,
      arrivalTime: Number(traveler.arrivalTime),
      now: chainNow,
      ended,
    };
    const plan = planFor(id, facts);
    if (plan.kind === 'blocked') {
      const vehicle = vehicleByClass(vehicleOf(traveler)).name;
      showPlaceHint(
        plan.post.location ?? 0,
        fastTravelBlockedLine(plan.reason, vehicle),
        performance.now(),
      );
      return;
    }
    const host: FastTravelHost = {
      sendTravel: async (to: LocationId, vehicleClass) => {
        const outcome = await runTransaction(travelTx.machine, {
          action: 'travel',
          submit: () => client.write(account, 'travel', [to, vehicleClass]),
          confirm: (hash) => client.confirm(hash),
          describeFailure,
        });
        if (outcome.ok) return { ok: true };
        const failure = travelTx.machine.getState().failure;
        return { ok: false, message: failure?.message ?? 'The trip did not start.' };
      },
      refresh,
      chain: () => {
        const current = latest.current.profile;
        return {
          location: locationOf(current),
          arrivalTime: Number(current.arrivalTime),
          // Between the clock's ticks, the world's chain time is finer.
          now: Math.max(latest.current.now, Math.floor(worldChainTime())),
        };
      },
      requestHere: (to) => {
        const world = useWorldStore.getState();
        if (to !== undefined) world.setHereRequest(to);
        else if (world.hereRequest !== undefined) world.setHereRequest(undefined);
      },
      worldArrived: (to) => {
        const world = useWorldStore.getState();
        return world.area === to && world.trip === undefined && world.hereTrip === undefined;
      },
      moveTo,
      settle: async () => {
        // The arrival of a trip parks the vehicle at the place's own spot (`vehicle-step.ts`):
        // it comes back beside the post, now that the world shows the destination.
        requestVehiclePlacement(onGround(plan.post.parking));
        useFastTravelStore.setState({ settled: false });
        return until(() => useFastTravelStore.getState().settled, SETTLE_TIMEOUT_MS);
      },
      setPhase: (next, arrivalTime) => {
        useFastTravelStore.setState((state) => ({
          phase: next,
          post: next === 'idle' ? undefined : id,
          arrivalTime: next === 'idle' ? undefined : (arrivalTime ?? state.arrivalTime),
          departedAt:
            next === 'traveling' && state.phase !== 'traveling'
              ? Math.floor(worldChainTime())
              : next === 'idle'
                ? undefined
                : state.departedAt,
        }));
      },
      wait: sleep,
      until,
    };
    void (async () => {
      const outcome = await runFastTravel(plan, host);
      if (!outcome.ok) showPlaceHint(plan.post.location ?? 0, outcome.message, performance.now());
      await refresh();
    })();
  }, [requested, client, account, refresh, travelTx.machine]);
}
