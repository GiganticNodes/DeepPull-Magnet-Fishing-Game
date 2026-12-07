import type { LocationId } from '@deeppull/game-data';

import type { GamePanel } from '../../state/player-store.ts';
import type { Trip, WorldArea } from '../world-sync.ts';

/**
 * The rules of a trip the map sets off (open world plan ruling 2, bug 146). Pure; public facts
 * only. `drive-store.ts` applies them as the world store follows the chain.
 *
 * - A trip shown on the road starts with "Drive for me" on: the vehicle follows the road to the
 *   destination's landing at the normal pace, so a trip nobody steers still arrives. Any movement
 *   key takes the wheel (`vehicle-step.ts`), and the trip's button turns it off and on again.
 *   A tow drives itself.
 * - "Drive for me" ends with the trip: it never outlives the trip that turned it on, so a later
 *   drive by hand (and the departure trigger of ADR 0018, which waits while it is on) is free.
 * - The map promises a counter at the destination (the merchant in Town, fishing at a lake): it
 *   opens as the trip arrives there, unless the player opened another panel on the way.
 */

/** A counter the map promised to open when its trip arrives at `to`. */
export interface ArrivalPromise {
  readonly to: LocationId;
  readonly panel: GamePanel;
}

/** The counter a map trip opens at its destination: the merchant in Town, fishing at a lake. */
export function arrivalPanelOf(to: LocationId): GamePanel {
  return to === 0 ? 'merchant' : 'fishing';
}

/** True when two looks at the world show the same trip: the same destination and arrival time. */
export function sameTrip(a: Trip | undefined, b: Trip | undefined): boolean {
  if (a === undefined || b === undefined) return a === b;
  return a.to === b.to && a.arrivalTime === b.arrivalTime && a.tow === b.tow;
}

/** "Drive for me" as a trip appears on the road: on, unless the tow truck pulls the vehicle. */
export function autoDriveAtStart(trip: Trip): boolean {
  return !trip.tow;
}

/**
 * The panel to open as a trip ends in `area`, or undefined.
 *
 * @param open The panel in the player store. The map that set off closed as the trip started
 *   (`MapScreen`), so a panel open now, the map included, is one the player opened on the way
 *   (bug 162: the map opens on the road): it stays.
 */
export function arrivalPanel(
  promise: ArrivalPromise | undefined,
  area: WorldArea,
  open: GamePanel | undefined,
): GamePanel | undefined {
  if (promise?.to !== area) return undefined;
  return open === undefined ? promise.panel : undefined;
}
