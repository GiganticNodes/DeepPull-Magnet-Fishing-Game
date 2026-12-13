import type { LakeId, LocationId } from '@deeppull/game-data';

import { formatDuration } from '../../lib/format.ts';
import { secondsUntil } from '../../lib/time.ts';
import { travelOptions, vehicleOf, type TravelBlocker, type Traveler } from '../travel.ts';

/**
 * What the fishing spot of a lake offers (open world plan ruling 4), as a pure decision. The chain
 * is the authority on where the player is: casting needs the player at that lake and arrived
 * (PRD 8.4, check 2). A player who walked or drove to a lake without the map's trip gets the trip
 * started right there, at the shore: one `travel` transaction, then the fish prompt counts down
 * until the chain's minimum travel time has passed (the player walks or drives freely meanwhile).
 * The location is never faked.
 */

/** What pressing the interact key at a lake's fishing spot does. */
export type SpotOffer =
  /** The chain has the player at this lake and arrived: fishing starts. */
  | { readonly kind: 'fish' }
  /** The chain has the player elsewhere: the trip to this lake starts here. */
  | { readonly kind: 'trip'; readonly seconds: number }
  /** The trip to this lake is under way: the chain lets the player cast from `arrivalTime`. */
  | { readonly kind: 'setup'; readonly arrivalTime: number }
  /**
   * A trip's `travel` transaction is on its way and the chain has not shown it yet: no cast and
   * no second trip, whatever the last profile read says. Waits like `setup`.
   */
  | { readonly kind: 'sending' }
  /** The trip cannot start: the vehicle is not allowed there, or not enough fuel. */
  | { readonly kind: 'blocked'; readonly reason: TravelBlocker }
  /** Another trip is under way, or the season is over. */
  | { readonly kind: 'away'; readonly reason: 'traveling' | 'ended' };

/** The public facts of the player and the chain the offer depends on. */
export interface SpotFacts {
  readonly traveler: Traveler;
  /** When the player arrives where the chain says it is, chain seconds. */
  readonly arrivalTime: number;
  /** The chain time now. */
  readonly now: number;
  /** True once the season is over: no cast and no trip is possible. */
  readonly ended: boolean;
  /**
   * True while a trip's transaction is sent and not yet on chain (a `travel` or `tow` that runs,
   * or a trip that asked to keep the player where it stands). The last profile read still shows
   * the old place, so a cast would go to the wrong lake or meet the trip on chain.
   */
  readonly tripPending?: boolean;
}

/** The offer of the fishing spot of `lakeId`. */
export function spotOffer(lakeId: LakeId, facts: SpotFacts): SpotOffer {
  if (facts.ended) return { kind: 'away', reason: 'ended' };
  if (facts.tripPending === true) return { kind: 'sending' };
  const location = facts.traveler.location as LocationId;
  const arrived = facts.now >= facts.arrivalTime;
  if (location === lakeId) {
    return arrived ? { kind: 'fish' } : { kind: 'setup', arrivalTime: facts.arrivalTime };
  }
  if (!arrived) return { kind: 'away', reason: 'traveling' };
  const option = travelOptions(facts.traveler, vehicleOf(facts.traveler)).find(
    (candidate) => candidate.destination.id === lakeId,
  );
  if (option === undefined) return { kind: 'away', reason: 'traveling' };
  if (option.blocker !== undefined) return { kind: 'blocked', reason: option.blocker };
  return { kind: 'trip', seconds: option.seconds };
}

/** What the prompt at the fishing spot is worded from, besides the offer. */
export interface SpotLabelContext {
  /** The name of the player's vehicle, for a lake closed to it. */
  readonly vehicle: string;
  /** The chain time now, for the countdown of a trip under way. */
  readonly now: number;
  /** True while the `travel` transaction of a trip started at this shore is on its way. */
  readonly starting?: boolean;
}

/**
 * The prompt at the fishing spot for an offer: one short line. While the chain's minimum travel
 * time of a trip started at the shore runs, the prompt itself counts down to the arrival (no
 * standing banner): the wait is the contract's rule (`NotArrived` until `arrivalTime`).
 */
export function spotLabel(offer: SpotOffer, context: SpotLabelContext): string {
  switch (offer.kind) {
    case 'fish':
      return 'Fish';
    case 'trip':
      // One press starts the trip right here; the chain lets the player cast once it arrives.
      return context.starting === true
        ? 'Starting your trip'
        : `Fish here (ready in ${formatDuration(offer.seconds)})`;
    case 'setup':
      return `Fish in ${formatDuration(secondsUntil(offer.arrivalTime, context.now))}`;
    case 'sending':
      return context.starting === true ? 'Starting your trip' : 'Your trip is on its way';
    case 'blocked':
      switch (offer.reason) {
        case 'vehicle':
          return `Closed to the ${context.vehicle}`;
        case 'fuel':
          return 'Not enough fuel to come here';
      }
      break;
    case 'away':
      return offer.reason === 'ended' ? 'The season is over' : 'On a trip';
  }
  return 'Fish';
}

/** True when pressing the interact key at the spot does something: fish or start the trip. */
export function spotActs(offer: SpotOffer): boolean {
  return offer.kind === 'fish' || offer.kind === 'trip';
}

/**
 * True while the spot's prompt only counts down: the trip started at the shore runs, or a
 * trip's transaction is on its way. The prompt shows dimmed, and a press only nudges it.
 */
export function spotWaits(offer: SpotOffer, starting: boolean): boolean {
  return offer.kind === 'setup' || offer.kind === 'sending' || (offer.kind === 'trip' && starting);
}

/**
 * What becomes of a press at a spot that came too early (New B): fishing never starts by itself.
 * `keep` while the wait runs, `ready` once the spot fishes (the line says the key works now, and
 * the player presses it again), `forget` when the wait led elsewhere (a trip to another place).
 */
export type EarlyPress = 'keep' | 'ready' | 'forget';

export function earlyPress(offer: SpotOffer | undefined, starting: boolean): EarlyPress {
  switch (offer?.kind) {
    case 'fish':
      return 'ready';
    case 'setup':
    case 'sending':
      return 'keep';
    case 'trip':
      return starting ? 'keep' : 'forget';
    default:
      return 'forget';
  }
}
