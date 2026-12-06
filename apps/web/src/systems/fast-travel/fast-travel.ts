import type { LocationId, ToolClass } from '@deeppull/game-data';

import { formatDuration } from '../../lib/format.ts';
import type { SpotFacts } from '../fishing/trip-here.ts';
import { travelOptions, vehicleOf, type TravelBlocker } from '../travel.ts';
import type { TravelPost } from './travel-posts.ts';

/**
 * Fast travel to a marked travel post (ADR 0011), as a pure decision and a runner over injected
 * effects. The chain stays the only authority on where the player is:
 *
 * - A post of the place the chain already has the player at, or a post on the road between
 *   places, is a move of the player and the vehicle only: the screen fades, the player stands at
 *   the post, and the world shows once the destination has loaded. Nothing is sent.
 * - A post of another place sends the normal `travel` transaction first, with every rule of the
 *   contract (permit, vehicle, fuel, CLAUDE.md section 7 rule 13). The player is moved only once
 *   it is mined, and the world shows only once the chain time has passed the `arrivalTime` the
 *   contract stored ("Travelling... N s") and the world shows the arrival. The client never
 *   sets the location, and the minimum travel time is never shortened.
 *
 * It is refused while fishing, swimming, getting in or out, while a chain action or a trip is
 * under way, and while the vehicle is moving.
 */

/** Why fast travel cannot start now. */
export type FastTravelBlock =
  /** The post was never marked. */
  | 'unmarked'
  /** The player already stands at the post. */
  | 'here'
  | 'fishing'
  | 'swimming'
  /** Getting in or out of the vehicle. */
  | 'boarding'
  /** A chain action or another fast travel is still running. */
  | 'pending'
  /** The vehicle is moving. */
  | 'moving'
  /** A trip is under way on chain. */
  | 'traveling'
  /** The season is over: no trip can start. */
  | 'ended'
  | TravelBlocker;

/** What the player is doing now, besides the chain. Presentation state only. */
export interface FastTravelState {
  readonly marked: boolean;
  readonly fishing: boolean;
  readonly swimming: boolean;
  readonly boarding: boolean;
  /** A chain action of the player is running, or another fast travel is. */
  readonly pending: boolean;
  /** The world shows a trip on the road or a trip started where the player stands. */
  readonly worldTrip: boolean;
  readonly driving: boolean;
  /** Speed of the vehicle while driving, meters per second. */
  readonly vehicleSpeed: number;
  /** Distance from the player to the post's arrival spot, meters. */
  readonly distance: number;
}

export type FastTravelPlan =
  /** Only the player and the vehicle move. */
  | { readonly kind: 'move'; readonly post: TravelPost }
  /** The `travel` transaction to `to` first, then the move. */
  | {
      readonly kind: 'trip';
      readonly post: TravelPost;
      readonly to: LocationId;
      readonly vehicleClass: ToolClass;
      /** The minimum travel time the contract enforces. */
      readonly seconds: number;
    }
  | { readonly kind: 'blocked'; readonly post: TravelPost; readonly reason: FastTravelBlock };

/** A vehicle at or below this speed stands still enough to travel, meters per second. */
export const STANDSTILL_MPS = 1;
/** Closer than this to the arrival spot, the player already stands at the post, meters. */
export const AT_POST_METERS = 3;

/** What fast travel to `post` does now, or why it cannot start. */
export function fastTravelPlan(
  post: TravelPost,
  chain: SpotFacts,
  state: FastTravelState,
): FastTravelPlan {
  const blocked = (reason: FastTravelBlock): FastTravelPlan => ({ kind: 'blocked', post, reason });
  if (!state.marked) return blocked('unmarked');
  if (state.fishing) return blocked('fishing');
  if (state.swimming) return blocked('swimming');
  if (state.boarding) return blocked('boarding');
  if (state.pending) return blocked('pending');
  if (state.worldTrip || chain.now < chain.arrivalTime) return blocked('traveling');
  if (state.driving && Math.abs(state.vehicleSpeed) > STANDSTILL_MPS) return blocked('moving');
  const location = chain.traveler.location as LocationId;
  const to = post.location;
  if (to === undefined || to === location) {
    return state.distance < AT_POST_METERS ? blocked('here') : { kind: 'move', post };
  }
  if (chain.ended) return blocked('ended');
  const vehicleClass = vehicleOf(chain.traveler);
  const option = travelOptions(chain.traveler, vehicleClass).find(
    (candidate) => candidate.destination.id === to,
  );
  if (option === undefined) return blocked('traveling');
  if (option.blocker !== undefined) return blocked(option.blocker);
  return { kind: 'trip', post, to, vehicleClass, seconds: option.seconds };
}

/** The button of a post on the map: what a press does, in two or three words. */
export function fastTravelLabel(plan: FastTravelPlan): string {
  if (plan.kind === 'trip') return `Travel here (${formatDuration(plan.seconds)})`;
  return 'Travel here';
}

/** Why fast travel cannot start, in one short line. */
export function fastTravelBlockedLine(reason: FastTravelBlock, vehicleName: string): string {
  switch (reason) {
    case 'unmarked':
      return 'Mark this travel post first: walk up to it.';
    case 'here':
      return 'You are already here.';
    case 'fishing':
      return 'Put the magnet away first.';
    case 'swimming':
      return 'Get out of the water first.';
    case 'boarding':
      return 'Wait until you are in or out of the vehicle.';
    case 'pending':
      return 'Wait for the action under way to finish.';
    case 'moving':
      return 'Stop the vehicle first.';
    case 'traveling':
      return 'A trip is under way.';
    case 'ended':
      return 'The season is over: no trip can start.';
    case 'permit':
      return 'Needs the lake permit.';
    case 'vehicle':
      return `Closed to the ${vehicleName}.`;
    case 'fuel':
      return 'Not enough fuel for this trip.';
  }
}

/** The steps of a fast travel, for the screen that covers the world meanwhile. */
export type FastTravelPhase =
  | 'idle'
  /** The screen goes dark. */
  | 'leaving'
  /** The `travel` transaction is being sent and mined. */
  | 'setting-off'
  /** The trip is on chain: the minimum travel time runs. */
  | 'traveling'
  /** The destination loads under the dark screen. */
  | 'arriving'
  /** The screen clears. */
  | 'showing';

/** The line on the dark screen in a phase. `secondsLeft` counts the chain's travel time. */
export function fastTravelLine(
  phase: FastTravelPhase,
  name: string,
  secondsLeft: number | undefined,
): string {
  switch (phase) {
    case 'setting-off':
      return `Setting off for ${name}`;
    case 'traveling':
      return secondsLeft !== undefined && secondsLeft > 0
        ? `Travelling... ${formatDuration(secondsLeft)}`
        : 'Travelling...';
    case 'idle':
    case 'leaving':
    case 'arriving':
    case 'showing':
      return name;
  }
}

/** What the chain says about the player now, as the runner reads it. */
export interface ChainSnapshot {
  readonly location: LocationId;
  readonly arrivalTime: number;
  readonly now: number;
}

export type TravelOutcome =
  { readonly ok: true } | { readonly ok: false; readonly message: string };

/** The effects the runner drives. The game wires them to the chain, the world, and the screen. */
export interface FastTravelHost {
  /** Sends the normal `travel` transaction of the session key and waits for it to be mined. */
  readonly sendTravel: (to: LocationId, vehicleClass: ToolClass) => Promise<TravelOutcome>;
  /** Reads the public profile and the chain clock again. */
  readonly refresh: () => Promise<void>;
  /** The chain's public facts as last read. */
  readonly chain: () => ChainSnapshot;
  /**
   * Tells the world that the trip to `to` is started where the player is going to stand, so it
   * shows no road (`hereRequest` of the world store); undefined takes the request back.
   */
  readonly requestHere: (to: LocationId | undefined) => void;
  /** True once the world shows the arrival at `to`: the player settled there, no trip left. */
  readonly worldArrived: (to: LocationId) => boolean;
  /** Stands the player at the post and parks the vehicle there; true once the player stands. */
  readonly moveTo: (post: TravelPost) => Promise<boolean>;
  /** Waits until the world around the player has loaded; true when it settled in time. */
  readonly settle: () => Promise<boolean>;
  readonly setPhase: (phase: FastTravelPhase, arrivalTime?: number) => void;
  /** Resolves after `ms` milliseconds. */
  readonly wait: (ms: number) => Promise<void>;
  /** Resolves true once `check` holds, false after `timeoutMs`; checks every `stepMs`. */
  readonly until: (check: () => boolean, timeoutMs: number, stepMs?: number) => Promise<boolean>;
}

/** How long the screen takes to go dark and to clear, milliseconds. */
export const FADE_MS = 420;
/** How long the mined trip may take to show in the profile read, milliseconds. */
export const PROFILE_WAIT_MS = 20_000;
/** Extra time past the arrival for the world to show it, before the screen clears anyway. */
export const ARRIVAL_GRACE_MS = 90_000;

/**
 * Runs a fast travel. The location changes only through the mined `travel` transaction, and the
 * world is shown at the destination of a trip only once the chain time has passed the arrival
 * time the contract stored. A failed transaction leaves the player where it stood.
 */
export async function runFastTravel(
  plan: Exclude<FastTravelPlan, { readonly kind: 'blocked' }>,
  host: FastTravelHost,
): Promise<TravelOutcome> {
  const { post } = plan;
  host.setPhase('leaving');
  await host.wait(FADE_MS);
  let arrivalTime: number | undefined;
  if (plan.kind === 'trip') {
    host.setPhase('setting-off');
    host.requestHere(plan.to);
    const sent = await host.sendTravel(plan.to, plan.vehicleClass);
    await host.refresh();
    const onChain = sent.ok
      ? await host.until(() => host.chain().location === plan.to, PROFILE_WAIT_MS)
      : false;
    if (!onChain) {
      host.requestHere(undefined);
      host.setPhase('showing');
      await host.wait(FADE_MS);
      host.setPhase('idle');
      return sent.ok ? { ok: false, message: 'The trip did not show on chain.' } : sent;
    }
    arrivalTime = host.chain().arrivalTime;
    host.setPhase('traveling', arrivalTime);
  }
  await host.moveTo(post);
  if (plan.kind === 'trip' && arrivalTime !== undefined) {
    const deadline = arrivalTime;
    const tripMs = Math.max(0, deadline - host.chain().now) * 1_000;
    // The chain's minimum travel time runs in full; the screen stays dark meanwhile.
    await host.until(
      () => host.chain().now >= deadline && host.worldArrived(plan.to),
      tripMs + ARRIVAL_GRACE_MS,
      250,
    );
  }
  host.setPhase('arriving', arrivalTime);
  await host.settle();
  host.setPhase('showing');
  await host.wait(FADE_MS);
  host.setPhase('idle');
  return { ok: true };
}
