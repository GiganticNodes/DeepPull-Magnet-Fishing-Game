import {
  LOCATIONS,
  TOW_TIME_FACTOR,
  travelSeconds,
  type LocationId,
  type ToolClass,
} from '@deeppull/game-data';

import type { GamePanel } from '../state/player-store.ts';
import { tripLength, tripPoint, type Pose } from './world-layout.ts';

/**
 * How the 3D world follows the chain (open world plan ruling 2). The chain is the source of
 * truth: a trip exists in the world once the profile shows the mined `travel` (or
 * `towToTown`), and it ends no earlier than the `arrivalTime` the contract stored. Everything
 * here reads public facts only. Pure functions; `useWorldSync` feeds them.
 */

/** On foot in Town or at a lake, or at the wheel. */
export type WorldMode = 'onFoot' | 'driving';
/** The place the world shows the player at: Town, a lake, or the road between. */
export type WorldArea = LocationId | 'road';
/** What the camera attends to: the world, the water while fishing, or a counter. */
export type WorldFocus = 'free' | 'fishing' | 'counter';
/**
 * Who decides when a trip ends in the world, besides the chain: the chain alone, or the
 * vehicle too. The driving system sets `vehicle` and then reports the arrival in the
 * destination area; the world shows the arrival once both have happened.
 */
export type ArrivalGate = 'chain' | 'vehicle';

/** A trip as the chain recorded it. Times are chain seconds. */
export interface Trip {
  readonly from: LocationId;
  readonly to: LocationId;
  /** The timestamp of the block that holds the `travel` or `towToTown` transaction. */
  readonly startedAt: number;
  /** When the contract lets the player act at `to`. */
  readonly arrivalTime: number;
  /** True when the tow truck brings the vehicle home (`towToTown`). */
  readonly tow: boolean;
  /**
   * False while `from`, `tow`, and `startedAt` are a guess: after a reload mid trip, until the
   * player's last `Traveled` event is read.
   */
  readonly known: boolean;
  /** True once the vehicle reached the destination area. Only read when the gate is `vehicle`. */
  readonly reached: boolean;
}

/** What the chain says about the player now: the public profile and the chain clock. */
export interface ChainFacts {
  readonly location: LocationId;
  readonly vehicleClass: ToolClass;
  /** Chain seconds. */
  readonly arrivalTime: number;
  /** The chain time now. */
  readonly now: number;
  /** The chain time at which the profile was read. */
  readonly observedAt: number;
}

/**
 * Where one trip began, read from the player's public events (`Traveled`, `Towed`): the only
 * record of it, since the profile names the destination and the arrival only. `to` and
 * `arrivalTime` name the trip it belongs to.
 */
export interface TripStart {
  readonly to: LocationId;
  readonly arrivalTime: number;
  readonly from: LocationId;
  readonly tow: boolean;
}

/** The place the player was last seen standing at, arrived, and when (chain time). */
export interface Settled {
  readonly location: LocationId;
  readonly seenAt: number;
}

/** The part of the world that follows the chain. */
export interface WorldView {
  readonly mode: WorldMode;
  readonly area: WorldArea;
  readonly trip: Trip | undefined;
  readonly settled: Settled | undefined;
  /**
   * A trip the player started on foot at the shore of its destination (`systems/fishing/
   * trip-here.ts`): the chain counts its minimum travel time while the player sets up the gear
   * where it stands, so the world shows no road and moves nobody. Undefined otherwise.
   */
  readonly hereTrip?: HereTrip | undefined;
}

/** A trip to the lake the player already stands at, as the chain recorded it. */
export interface HereTrip {
  readonly to: LocationId;
  /** When the contract lets the player act at `to`, chain seconds. */
  readonly arrivalTime: number;
}

export const INITIAL_WORLD_VIEW: WorldView = {
  mode: 'onFoot',
  area: 0,
  trip: undefined,
  settled: undefined,
};

/**
 * How old the chain state in a profile read may be, in seconds: the age of the latest block
 * on Sepolia (12 second slots) plus the time the read took, with room for clock error.
 */
export const STATE_LAG_SECONDS = 20;

/** The shortest trip the contract allows, in seconds: Town and Village Pond. */
export const SHORTEST_TRIP_SECONDS = Math.min(
  ...LOCATIONS.flatMap((from) =>
    LOCATIONS.filter((to) => to.id !== from.id).map((to) => travelSeconds(from.id, to.id)),
  ),
);

/** How long a trip takes on chain: the minimum travel time, or twice the way home for a tow. */
export function tripSeconds(from: LocationId, to: LocationId, tow: boolean): number {
  return tow ? TOW_TIME_FACTOR * travelSeconds(from, 0) : travelSeconds(from, to);
}

/** The longest trip the contract allows, in seconds: the tow from Quarry Lake. */
export const LONGEST_TRIP_SECONDS = Math.max(
  ...LOCATIONS.flatMap((from) =>
    LOCATIONS.filter((to) => to.id !== from.id).flatMap((to) => [
      tripSeconds(from.id, to.id, false),
      to.id === 0 ? tripSeconds(from.id, 0, true) : 0,
    ]),
  ),
);

/** Share of a trip that the chain time has covered, 0 at the start and 1 at the arrival. */
export function tripShare(trip: Trip, now: number): number {
  const duration = trip.arrivalTime - trip.startedAt;
  if (duration <= 0) return 1;
  return Math.min(1, Math.max(0, (now - trip.startedAt) / duration));
}

/**
 * Where the chain time puts the vehicle: the share of the trip covered, along the route
 * through the junction. This is where a reload mid trip places the vehicle (ruling 2), and
 * the pace of a trip nobody drives.
 */
export function tripPose(trip: Trip, now: number): Pose {
  return tripPoint(trip.from, trip.to, tripShare(trip, now) * tripLength(trip.from, trip.to));
}

function tripOf(
  from: LocationId,
  to: LocationId,
  arrivalTime: number,
  tow: boolean,
  known: boolean,
): Trip {
  return {
    from,
    to,
    arrivalTime,
    tow,
    known,
    reached: false,
    startedAt: arrivalTime - tripSeconds(from, to, tow),
  };
}

/**
 * A trip whose start nobody saw: Town for a trip to a lake when the time left fits, otherwise
 * the shortest trip that fits the time left.
 */
function guessTrip(facts: ChainFacts): Trip {
  const { location: to, arrivalTime } = facts;
  const remaining = Math.max(0, arrivalTime - facts.now);
  const candidates = LOCATIONS.filter((from) => from.id !== to).flatMap((from) => [
    { from: from.id, tow: false },
    ...(to === 0 ? [{ from: from.id, tow: true }] : []),
  ]);
  const fitting = candidates
    .filter((candidate) => tripSeconds(candidate.from, to, candidate.tow) >= remaining)
    .sort(
      (a, b) =>
        Number(b.from === 0) - Number(a.from === 0) ||
        tripSeconds(a.from, to, a.tow) - tripSeconds(b.from, to, b.tow),
    );
  const longest = [...candidates].sort(
    (a, b) => tripSeconds(b.from, to, b.tow) - tripSeconds(a.from, to, a.tow),
  );
  const choice = fitting[0] ?? longest[0] ?? { from: 0, tow: false };
  return tripOf(choice.from, to, arrivalTime, choice.tow, false);
}

function startMatches(start: TripStart | undefined, facts: ChainFacts): start is TripStart {
  return (
    start?.to === facts.location &&
    start.arrivalTime === facts.arrivalTime &&
    start.from !== start.to
  );
}

/**
 * The trip the chain shows now (`facts.now < facts.arrivalTime`).
 *
 * The profile names the destination and the arrival only. The start comes from the player's
 * events when they were read (`start`), or else from where the player was last seen
 * standing. That is certain when the sighting is so recent that no other trip fits in
 * between: then a drive home and a tow are also told apart by the time left, because a tow
 * takes twice as long. Otherwise the trip is a guess, marked `known: false`.
 */
export function resolveTrip(
  facts: ChainFacts,
  settled: Settled | undefined,
  start: TripStart | undefined,
): Trip {
  const { location: to, arrivalTime } = facts;
  if (startMatches(start, facts)) return tripOf(start.from, to, arrivalTime, start.tow, true);
  if (settled !== undefined && settled.location !== to) {
    const from = settled.location;
    const fresh = facts.now - settled.seenAt + STATE_LAG_SECONDS < SHORTEST_TRIP_SECONDS;
    const tow = to === 0 && arrivalTime - facts.now > travelSeconds(from, 0);
    return tripOf(from, to, arrivalTime, tow, fresh);
  }
  return guessTrip(facts);
}

/** The newest trip a profile read showed: where it goes, and when it arrives. */
export interface TripMark {
  readonly location: LocationId;
  readonly arrivalTime: number;
}

/**
 * The facts the world follows: a profile read older than the newest trip seen keeps that trip.
 * A load balanced endpoint may answer a read from a node a block behind the one before; the
 * world then saw the new trip vanish and come back, and put the player on the road as if a map
 * trip had started (the vehicle disappeared and reappeared). Every trip moves `arrivalTime`
 * forward, since the contract starts one only after the last arrival (`NotArrived`), so a lower
 * one is an older state of the chain, never a new one.
 */
export function newestFacts(facts: ChainFacts, mark: TripMark | undefined): ChainFacts {
  if (mark === undefined || facts.arrivalTime >= mark.arrivalTime) return facts;
  return { ...facts, location: mark.location, arrivalTime: mark.arrivalTime };
}

/** The newest trip seen after a read. */
export function nextTripMark(facts: ChainFacts, mark: TripMark | undefined): TripMark {
  if (mark !== undefined && mark.arrivalTime >= facts.arrivalTime) return mark;
  return { location: facts.location, arrivalTime: facts.arrivalTime };
}

function sameTrip(trip: Trip | undefined, facts: ChainFacts): trip is Trip {
  return trip?.to === facts.location && trip.arrivalTime === facts.arrivalTime;
}

/**
 * The world after a new look at the chain. Returns `view` itself when nothing changed, so a
 * store can skip the update.
 *
 * - A new trip on chain puts the player on the road, driving.
 * - The arrival settles the player on foot at the destination once the chain time has passed
 *   `arrivalTime` and, when the gate is `vehicle`, the vehicle has reached the area. A player
 *   who drives the vehicle into the area by hand stays at the wheel (`atWheel`): the trip only
 *   ends, and the vehicle rolls on where it is (bug 140: it used to stop dead on the landing,
 *   as if it hit an invisible wall, and put the driver out). "Drive for me" and a tow still
 *   end with the player on foot beside the parked vehicle.
 * - Otherwise the mode stays what the player chose (for example, at the wheel in Town).
 *
 * - A trip asked for from the shore of its destination (`here`), at a Town counter for Town, or
 *   by the departure trigger as the player sets off (ADR 0018), keeps the player where it is:
 *   the world only notes it (`hereTrip`) until the arrival, which changes the area and keeps the
 *   mode (a driver stays at the wheel).
 *
 * @param start Where the current trip began, when the player's events were read.
 * @param here The lake the player asked a trip to while standing at its shore, if any.
 * @param atWheel True while the player drives the vehicle by hand (`handDriving`).
 */
export function syncWorld(
  view: WorldView,
  facts: ChainFacts,
  gate: ArrivalGate,
  start: TripStart | undefined,
  here?: LocationId,
  atWheel = false,
): WorldView {
  const current = view.trip;
  if (facts.now < facts.arrivalTime) {
    if (sameTrip(current, facts)) {
      if (current.known || !startMatches(start, facts)) return view;
      const resolved = resolveTrip(facts, view.settled, start);
      return { ...view, trip: { ...resolved, reached: current.reached } };
    }
    const shore = view.hereTrip;
    if (shore?.to === facts.location && shore.arrivalTime === facts.arrivalTime) return view;
    if (here !== undefined && here === facts.location && view.trip === undefined) {
      return { ...view, hereTrip: { to: facts.location, arrivalTime: facts.arrivalTime } };
    }
    return {
      ...view,
      mode: 'driving',
      area: 'road',
      trip: resolveTrip(facts, view.settled, start),
      hereTrip: undefined,
    };
  }

  if (sameTrip(current, facts) && gate === 'vehicle' && !current.reached) return view;
  const settled: Settled = { location: facts.location, seenAt: facts.observedAt };
  if (current === undefined && view.settled?.location === facts.location) {
    return view.settled.seenAt === settled.seenAt ? view : { ...view, settled };
  }
  // The vehicle the player drives reached the area: the trip ends with the driver at the wheel.
  const driven = atWheel && gate === 'vehicle' && sameTrip(current, facts) && !current.tow;
  // A trip that kept the player where it is (a shore, a counter, a post, or the departure
  // trigger while the player drives or walks off, ADR 0018) keeps the player as it is too: a
  // driver stays at the wheel wherever the arrival finds it.
  // A trip asked for that way whose first sight is already past its arrival (its receipt came
  // late) keeps the player too: putting a driver on foot at the landing made the car vanish.
  const kept =
    current === undefined && (view.hereTrip?.to === facts.location || here === facts.location);
  const mode: WorldMode = kept ? (atWheel ? 'driving' : view.mode) : driven ? 'driving' : 'onFoot';
  return { mode, area: facts.location, trip: undefined, settled };
}

/** Panels that are a counter in Town: the camera turns to the character behind it. */
const COUNTER_PANELS: ReadonlySet<GamePanel> = new Set([
  'merchant',
  'workshop',
  'stall',
  'board',
  'museum',
]);

/** What the camera attends to while a panel is open. */
export function focusOf(panel: GamePanel | undefined, traveling: boolean): WorldFocus {
  if (traveling || panel === undefined) return 'free';
  if (panel === 'fishing') return 'fishing';
  return COUNTER_PANELS.has(panel) ? 'counter' : 'free';
}
