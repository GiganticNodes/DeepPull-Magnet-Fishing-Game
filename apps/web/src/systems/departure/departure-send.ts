import type { LocationId } from '@deeppull/game-data';

import { travelOptions, vehicleOf, type Traveler } from '../travel.ts';

/**
 * When the departure trigger sends `travel` (ADR 0018): the player wants to be somewhere the
 * chain does not have it, and nothing stands in the way. One transaction at a time, never while
 * another trip of any kind runs, never before the chain has the player arrived (the contract
 * would refuse it with `NotArrived`), and never when the vehicle or the fuel cannot make the
 * trip (the shore and the map say why). A failed send is tried again after a pause, a few times,
 * until the player heads somewhere else. Pure; public facts only.
 */

/** The facts the decision reads. Times are chain seconds. */
export interface SendFacts {
  /** Where the player heads (`departure-intent.ts`). */
  readonly desire: LocationId;
  readonly traveler: Traveler;
  readonly arrivalTime: number;
  readonly now: number;
  /** True once the season is over. */
  readonly ended: boolean;
  /**
   * True while anything else moves the player or would: a `travel` on its way (this trigger's or
   * a shore's, a counter's, a post's), a trip of the map or a tow, a fast travel, or fishing.
   */
  readonly busy: boolean;
  /** The last failed send, if the desire has not changed since. */
  readonly failure: SendFailure | undefined;
}

/** A send that did not go through. */
export interface SendFailure {
  readonly to: LocationId;
  /** Chain seconds. */
  readonly at: number;
  /** Failed sends to `to` in a row. */
  readonly count: number;
}

/**
 * Pause after the first, second, and third failed send to the same place, in seconds; after the
 * last one the trigger waits for the player to head somewhere else.
 */
export const RETRY_SECONDS: readonly number[] = [3, 10, 20];

/**
 * The chain must be this far past `arrivalTime` before a send, in seconds: the next block may
 * carry a timestamp a little behind the clock the client estimates.
 */
export const ARRIVAL_GRACE_SECONDS = 1;

/** The place to send `travel` to now, or undefined. */
export function departureToSend(facts: SendFacts): LocationId | undefined {
  const { desire, traveler } = facts;
  if (facts.ended || facts.busy || desire === traveler.location) return undefined;
  if (facts.now < facts.arrivalTime + ARRIVAL_GRACE_SECONDS) return undefined;
  const failure = facts.failure;
  if (failure?.to === desire) {
    const pause = RETRY_SECONDS[failure.count - 1];
    if (pause === undefined || facts.now < failure.at + pause) return undefined;
  }
  const option = travelOptions(traveler, vehicleOf(traveler)).find(
    (candidate) => candidate.destination.id === desire,
  );
  if (option === undefined || option.blocker !== undefined) return undefined;
  return desire;
}

/** The failure record after a failed send to `to` at `at`. */
export function noteFailure(
  previous: SendFailure | undefined,
  to: LocationId,
  at: number,
): SendFailure {
  return { to, at, count: previous?.to === to ? previous.count + 1 : 1 };
}
