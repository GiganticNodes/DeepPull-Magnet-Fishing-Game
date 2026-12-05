import { LOCATIONS, type CharacterId, type LocationId } from '@deeppull/game-data';

import { availablePanels, type Whereabouts } from '../../screens/panels.ts';
import type { GamePanel } from '../../state/player-store.ts';
import { CHARACTER_PANELS } from './talk.ts';

/**
 * Whether the counter of a character opens when the player talks to it. A counter acts on
 * chain only where the chain puts the player: `requestPurchase`, `sellCargo`, `claimMission`,
 * and the rest check that the player is in Town and has arrived (CLAUDE.md section 7 rule 13).
 * The open world lets a player walk or drive into Town without a trip, so a talk there must say
 * why the counter stays shut instead of doing nothing. Pure; public facts only.
 */

/** Why a counter stays shut. */
export type ClosedReason =
  /** The chain puts the player at another place: the last trip went there. */
  | 'away'
  /** A trip is under way: the counters open on arrival. */
  | 'traveling'
  /** The season is over: only the museum still works. */
  | 'ended';

export type CounterAccess =
  /** The character keeps no counter (the angler). */
  | { readonly kind: 'none' }
  | { readonly kind: 'open'; readonly panel: GamePanel }
  | {
      readonly kind: 'closed';
      readonly panel: GamePanel;
      readonly reason: ClosedReason;
      /** One short line for the HUD that says why and what to do. */
      readonly hint: string;
    };

/** What each counter is for, finishing "Travel to Town from the map to ...". */
const COUNTER_USE: Readonly<Record<Exclude<CharacterId, 'angler'>, string>> = {
  merchant: 'sell your haul or buy permits',
  mechanic: 'buy upgrades',
  fuelAttendant: 'buy fuel',
  curator: 'register your finds',
  streetVendor: 'buy hats, vests, and boots',
  kid: 'take on the jobs of the day',
};

function placeName(location: LocationId): string {
  return LOCATIONS.find((place) => place.id === location)?.name ?? 'another place';
}

/** The HUD line for a counter that stays shut. */
export function closedCounterHint(
  id: Exclude<CharacterId, 'angler'>,
  reason: ClosedReason,
  location: LocationId,
): string {
  switch (reason) {
    case 'away':
      return `Your last trip went to ${placeName(location)}. Travel to Town from the map to ${COUNTER_USE[id]}.`;
    case 'traveling':
      return 'Your trip is still under way. The counters open once you arrive.';
    case 'ended':
      return 'The season is over. Only the museum is still open.';
  }
}

function closedReason(where: Whereabouts): ClosedReason {
  if (where.ended) return 'ended';
  if (where.onTheRoad) return 'traveling';
  return 'away';
}

/** Whether talking to `id` opens its counter where the player is, and if not, why. */
export function counterAccess(id: CharacterId, where: Whereabouts): CounterAccess {
  const panel = CHARACTER_PANELS[id];
  if (id === 'angler' || panel === undefined) return { kind: 'none' };
  if (availablePanels(where).includes(panel)) return { kind: 'open', panel };
  const reason = closedReason(where);
  return { kind: 'closed', panel, reason, hint: closedCounterHint(id, reason, where.location) };
}
