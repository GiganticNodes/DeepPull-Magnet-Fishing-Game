import { LAKE_IDS, travelSeconds, type LocationId } from '@deeppull/game-data';

import { RUN_SPEED } from '../../entities/player/pace.ts';
import { placeOf, type Place } from '../world-layout.ts';
import { edgeDistance, zoneAt, zonePlace, type DepartureZone } from './departure-zones.ts';

/**
 * Where the player is heading, read from how it moves through the road graph (ADR 0018). The
 * chain's minimum travel time runs from the `travel` transaction, so the client sends it when
 * the player sets off, not when it arrives: a player who drives (or walks) to a lake then finds
 * the chain already there. This machine only names the place the chain should have the player
 * at (`desire`); `departure-send.ts` decides when to send. Pure; public facts only.
 *
 * The desire moves only at these trigger points, never in the middle of a road:
 *
 * - D1, driving out of Town onto a lake's road (past the Town edge every road leads to one lake),
 *   or onto it from the fields heading away from Town: that lake. This is also the branch at the
 *   junction for a player passing through Town.
 * - D2, driving out of a lake's area (its road leads only to the junction): Town. Lake to lake is
 *   D2, then D1 at the far side of Town: the same meters, fuel, and chain time as one trip.
 * - Approach, driving or walking: outside every area, closing in on a place within its approach
 *   distance, on that place's own road or off road (any road leads to Town): that place. It
 *   catches a U-turn, an off road drive, and a walk.
 * - Entering an area by any means: that place (the late fallback; the fish prompt counts down).
 *
 * Walking uses the approach and the entry only: a walk out of Town is seldom a trip, and once the
 * chain has the player elsewhere, Town is closed on foot (`walk-bounds.ts`).
 */

/** How the player moves: at the wheel, or on foot. */
export type Mover = 'drive' | 'walk';

/** One look at the player. */
export interface DepartureSample extends Place {
  /** Seconds, any clock that only moves forward. */
  readonly at: number;
  readonly mover: Mover;
}

export interface DepartureIntent {
  /** Where the player is on the road graph. */
  readonly zone: DepartureZone;
  /** The place the chain should have the player at. */
  readonly desire: LocationId;
  /** The last few positions, oldest first, for the approach. */
  readonly track: readonly DepartureSample[];
}

/** The approach of a driver: off road, or turning back, this close to an area's edge. */
export const DRIVE_APPROACH_METERS = 150;
/**
 * Room for the `travel` transaction to be mined, in seconds: a Sepolia slot and a little more.
 * A walker sets off this much earlier than the chain's minimum time alone would need.
 */
export const MINING_ALLOWANCE_SECONDS = 15;
/** A walker's approach starts this many meters further out still. */
const WALK_APPROACH_PAD_METERS = 20;
/** The approach reads the movement over this many seconds. */
export const TRACK_SECONDS = 1.5;
/** Closing in means at least this fast toward the place's center, in meters per second. */
export const CLOSING_SPEED = 1;

/**
 * How close to the edge of `to` the approach sets in: a driver's fixed distance, or how far a
 * running walker gets while the chain trip from `from` runs and its transaction is mined.
 */
export function approachMeters(mover: Mover, from: LocationId, to: LocationId): number {
  if (mover === 'drive') return DRIVE_APPROACH_METERS;
  const seconds = from === to ? 0 : travelSeconds(from, to);
  return RUN_SPEED * (seconds + MINING_ALLOWANCE_SECONDS) + WALK_APPROACH_PAD_METERS;
}

/** The intent at the start: the chain's place, wherever the player stands (a reload mid road). */
export function startIntent(location: LocationId, sample: DepartureSample): DepartureIntent {
  return { zone: zoneAt(sample), desire: location, track: [sample] };
}

/** The chain place changed by another way (the map, a shore, a counter, a post, a tow). */
export function resetIntent(intent: DepartureIntent, location: LocationId): DepartureIntent {
  return intent.desire === location ? intent : { ...intent, desire: location };
}

/** Speed toward a place's center over the track, meters per second (negative going away). */
export function closingSpeed(track: readonly DepartureSample[], place: LocationId): number {
  const first = track[0];
  const last = track.at(-1);
  if (first === undefined || last === undefined || last.at - first.at <= 0) return 0;
  const center = placeOf(place);
  const before = Math.hypot(first.x - center.x, first.z - center.z);
  const after = Math.hypot(last.x - center.x, last.z - center.z);
  return (before - after) / (last.at - first.at);
}

/** The place a crossing from one zone into another names, if any. */
function crossing(
  from: DepartureZone,
  to: DepartureZone,
  mover: Mover,
  track: readonly DepartureSample[],
): LocationId | undefined {
  const entered = zonePlace(to);
  if (entered !== undefined) return entered === zonePlace(from) ? undefined : entered;
  if (mover !== 'drive') return undefined;
  if (from.kind === 'lake') return 0;
  if (to.kind !== 'road') return undefined;
  if (from.kind === 'town') return to.lakeId;
  // Onto a lake's road from the fields, away from Town: the same branch as leaving Town on it.
  if (from.kind === 'wild' && closingSpeed(track, 0) <= -CLOSING_SPEED) return to.lakeId;
  return undefined;
}

/** True when the approach to `place` may set in from `zone`. */
function onWayTo(zone: DepartureZone, place: LocationId): boolean {
  if (zone.kind === 'wild') return true;
  if (zone.kind !== 'road') return false;
  return place === 0 || zone.lakeId === place;
}

/** The place the player closes in on, nearest edge first, if any. */
function approached(
  intent: DepartureIntent,
  zone: DepartureZone,
  track: readonly DepartureSample[],
  location: LocationId,
): LocationId | undefined {
  const last = track.at(-1);
  if (last === undefined || zonePlace(zone) !== undefined) return undefined;
  if (last.at - (track[0]?.at ?? last.at) < TRACK_SECONDS * 0.5) return undefined;
  let best: LocationId | undefined;
  let bestEdge = Infinity;
  for (const place of [0, ...LAKE_IDS] as const) {
    if (place === intent.desire || !onWayTo(zone, place)) continue;
    const edge = edgeDistance(place, last);
    if (edge > approachMeters(last.mover, location, place) || edge >= bestEdge) continue;
    if (closingSpeed(track, place) < CLOSING_SPEED) continue;
    best = place;
    bestEdge = edge;
  }
  return best;
}

/**
 * The intent after one more look at the player.
 *
 * @param location Where the chain has the player now (for the walker's approach distance).
 */
export function stepIntent(
  intent: DepartureIntent,
  sample: DepartureSample,
  location: LocationId,
): DepartureIntent {
  const zone = zoneAt(sample, intent.zone);
  const track = [...intent.track.filter((seen) => sample.at - seen.at <= TRACK_SECONDS), sample];
  const named =
    crossing(intent.zone, zone, sample.mover, track) ?? approached(intent, zone, track, location);
  return { zone, desire: named ?? intent.desire, track };
}
