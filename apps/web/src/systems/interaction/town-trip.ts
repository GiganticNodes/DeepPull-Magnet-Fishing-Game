import { CHARACTERS, type CharacterId } from '@deeppull/game-data';

import { formatDuration } from '../../lib/format.ts';
import type { SpotFacts } from '../fishing/trip-here.ts';
import { travelOptions, vehicleOf, type TravelBlocker } from '../travel.ts';
import { CHARACTER_PANELS } from './talk.ts';

/**
 * What Town's counters offer a player whom the chain puts somewhere else (open world plan ruling
 * 4, the Town side of "Fish here"). The open world lets a player walk or drive back into Town
 * without the map, but every counter acts on chain only where the chain puts the player
 * (`requestPurchase` reverts `NotInTown`, CLAUDE.md section 7 rule 13). Instead of sending the
 * player to the map, the character at the counter offers the trip right there: one press sends
 * the normal `travel` transaction to Town, and the counters open once the chain's minimum travel
 * time has passed. The location is never faked, and no rule moves off the chain. Pure; public
 * facts only.
 */

export type TownOffer =
  /** The chain has the player in Town and arrived: the counters open. */
  | { readonly kind: 'open' }
  /** The chain has the player elsewhere: the trip to Town starts here. */
  | { readonly kind: 'trip'; readonly seconds: number }
  /** The trip to Town is under way: the counters open at `arrivalTime`. */
  | { readonly kind: 'setup'; readonly arrivalTime: number }
  /** The trip cannot start: the tank cannot cover the way (only a tow helps). */
  | { readonly kind: 'blocked'; readonly reason: TravelBlocker }
  /** Another trip is under way, or the season is over. */
  | { readonly kind: 'away'; readonly reason: 'traveling' | 'ended' };

/** What talking to Town's counters does now. */
export function townOffer(facts: SpotFacts): TownOffer {
  if (facts.ended) return { kind: 'away', reason: 'ended' };
  const arrived = facts.now >= facts.arrivalTime;
  if (facts.traveler.location === 0) {
    return arrived ? { kind: 'open' } : { kind: 'setup', arrivalTime: facts.arrivalTime };
  }
  if (!arrived) return { kind: 'away', reason: 'traveling' };
  const option = travelOptions(facts.traveler, vehicleOf(facts.traveler)).find(
    (candidate) => candidate.destination.id === 0,
  );
  if (option === undefined) return { kind: 'away', reason: 'traveling' };
  if (option.blocker !== undefined) return { kind: 'blocked', reason: option.blocker };
  return { kind: 'trip', seconds: option.seconds };
}

/** True for a character who keeps a counter in Town. */
export function keepsCounter(id: CharacterId): boolean {
  return CHARACTER_PANELS[id] !== undefined;
}

/**
 * The prompt of a character for an offer: the one-press trip while the chain has the player
 * elsewhere, else the character's name (the counter opens, or the HUD says why it does not;
 * while the trip runs the HUD counts down, `townSetupLine`).
 */
export function townTripLabel(id: CharacterId, offer: TownOffer): string {
  const name = CHARACTERS[id].name;
  if (!keepsCounter(id) || offer.kind !== 'trip') return name;
  return `Travel here (${formatDuration(offer.seconds)})`;
}

/** The HUD line while the trip to Town runs. */
export function townSetupLine(secondsLeft: number): string {
  return secondsLeft > 0 ? `Arriving in Town: ${formatDuration(secondsLeft)}` : 'Arriving in Town';
}

/** What the HUD says when a press at a counter started the trip. */
export function townTripStartedLine(seconds: number): string {
  return `Trip to Town started: the counters open in ${formatDuration(seconds)}.`;
}

/**
 * What the HUD says when a press at a counter comes while the trip to Town still runs (a map
 * trip, or the departure on entering Town): the counter asked for opens by itself on arrival.
 */
export function townArrivingLine(secondsLeft: number): string {
  return secondsLeft > 0
    ? `Arriving in Town in ${formatDuration(secondsLeft)}: the counter opens then.`
    : 'Arriving in Town: the counter opens then.';
}

/** What the HUD says when a press at a counter cannot start the trip. */
export function townBlockedLine(reason: TravelBlocker): string {
  return reason === 'fuel'
    ? 'Not enough fuel to get back to Town: call the tow from the map.'
    : 'Your vehicle cannot make this trip: open the map.';
}
