import type { LakeId, LocationId } from '@deeppull/game-data';

import { formatDuration } from '../../lib/format.ts';
import { travelOptions, vehicleOf, type TravelBlocker, type Traveler } from '../travel.ts';

/**
 * What the fishing spot of a lake offers (open world plan ruling 4), as a pure decision. The chain
 * is the authority on where the player is: casting needs the player at that lake and arrived
 * (PRD 8.4, check 2). A player who walked or drove to a lake without the map's trip gets the trip
 * started right there, at the shore: one `travel` transaction, then a short wait while the gear
 * is set up, until the chain's minimum travel time has passed. The location is never faked.
 */

/** What pressing the interact key at a lake's fishing spot does. */
export type SpotOffer =
  /** The chain has the player at this lake and arrived: fishing starts. */
  | { readonly kind: 'fish' }
  /** The chain has the player elsewhere: the trip to this lake starts here. */
  | { readonly kind: 'trip'; readonly seconds: number }
  /** The trip to this lake is under way: the gear is being set up until `arrivalTime`. */
  | { readonly kind: 'setup'; readonly arrivalTime: number }
  /** The trip cannot start: no permit, the vehicle is not allowed there, or not enough fuel. */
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
}

/** The offer of the fishing spot of `lakeId`. */
export function spotOffer(lakeId: LakeId, facts: SpotFacts): SpotOffer {
  if (facts.ended) return { kind: 'away', reason: 'ended' };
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

/** The prompt at the fishing spot for an offer: one short line. */
export function spotLabel(offer: SpotOffer, names: { readonly vehicle: string }): string {
  switch (offer.kind) {
    case 'fish':
      return 'Fish';
    case 'trip':
      // The trip starts at the shore: the gear takes the chain's minimum travel time to set up.
      return `Fish here (${formatDuration(offer.seconds)} to set up)`;
    case 'setup':
      return 'Setting up';
    case 'blocked':
      switch (offer.reason) {
        case 'permit':
          return 'Needs the lake permit';
        case 'vehicle':
          return `Closed to the ${names.vehicle}`;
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
