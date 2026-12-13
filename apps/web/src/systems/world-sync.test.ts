import { TOW_TIME_FACTOR, travelSeconds, type LocationId } from '@deeppull/game-data';
import { describe, expect, it } from 'vitest';

import {
  INITIAL_WORLD_VIEW,
  LONGEST_TRIP_SECONDS,
  SHORTEST_TRIP_SECONDS,
  focusOf,
  newestFacts,
  nextTripMark,
  resolveTrip,
  syncWorld,
  tripPose,
  tripSeconds,
  tripShare,
  type ChainFacts,
  type WorldView,
} from './world-sync.ts';
import { lakeSite, pointAlong, roadLength } from './world-layout.ts';

/** The chain as the profile shows it at `now`, read just now. */
function facts(location: LocationId, arrivalTime: number, now: number): ChainFacts {
  return { location, vehicleClass: 1, arrivalTime, now, observedAt: now };
}

/** A player who was seen standing at `location` at chain time `seenAt`. */
function standingAt(location: LocationId, seenAt: number): WorldView {
  return { mode: 'onFoot', area: location, trip: undefined, settled: { location, seenAt } };
}

describe('trip times', () => {
  it('follow the contract: the minimum travel time, twice the way home for a tow', () => {
    expect(SHORTEST_TRIP_SECONDS).toBe(travelSeconds(0, 1));
    expect(SHORTEST_TRIP_SECONDS).toBe(9);
    expect(tripSeconds(4, 0, true)).toBe(TOW_TIME_FACTOR * travelSeconds(4, 0));
    expect(LONGEST_TRIP_SECONDS).toBe(tripSeconds(4, 0, true));
  });
});

describe('syncWorld', () => {
  it('settles the player on foot where the chain says at the first look', () => {
    const view = syncWorld(INITIAL_WORLD_VIEW, facts(2, 500, 1_000), 'chain', undefined);
    expect(view).toEqual({
      mode: 'onFoot',
      area: 2,
      trip: undefined,
      settled: { location: 2, seenAt: 1_000 },
    });
  });

  it('starts a trip once the profile shows the mined travel, and no sooner', () => {
    const before = standingAt(0, 1_000);
    // The transaction is still pending: the profile still shows Town, arrived.
    expect(syncWorld(before, facts(0, 900, 1_002), 'chain', undefined).trip).toBeUndefined();

    const started = 1_003;
    const arrival = started + travelSeconds(0, 1);
    const view = syncWorld(before, facts(1, arrival, 1_004), 'chain', undefined);
    expect(view.mode).toBe('driving');
    expect(view.area).toBe('road');
    expect(view.trip).toEqual({
      from: 0,
      to: 1,
      startedAt: started,
      arrivalTime: arrival,
      tow: false,
      // The shortest trip (9 s) is shorter than the age a profile read may have: another trip
      // could fit since the sighting, so the start is checked against the events (ADR 0018).
      known: false,
      reached: false,
    });
    // The next look at the same trip changes nothing.
    expect(syncWorld(view, facts(1, arrival, 1_005), 'chain', undefined)).toBe(view);
  });

  it('never shows the arrival before the arrival time', () => {
    const arrival = 1_040;
    const onRoad = syncWorld(standingAt(0, 1_000), facts(1, arrival, 1_004), 'chain', undefined);
    expect(syncWorld(onRoad, facts(1, arrival, arrival - 1), 'chain', undefined).area).toBe('road');
    const arrived = syncWorld(onRoad, facts(1, arrival, arrival), 'chain', undefined);
    expect(arrived).toEqual({
      mode: 'onFoot',
      area: 1,
      trip: undefined,
      settled: { location: 1, seenAt: arrival },
    });
  });

  it('waits for the vehicle when the driving system holds the arrival', () => {
    const arrival = 1_040;
    const onRoad = syncWorld(standingAt(0, 1_000), facts(1, arrival, 1_004), 'vehicle', undefined);
    const late = syncWorld(onRoad, facts(1, arrival, arrival + 20), 'vehicle', undefined);
    expect(late).toBe(onRoad);
    if (onRoad.trip === undefined) throw new Error('A trip is under way.');
    const reached = { ...onRoad, trip: { ...onRoad.trip, reached: true } };
    expect(syncWorld(reached, facts(1, arrival, arrival + 21), 'vehicle', undefined).area).toBe(1);
    // A vehicle that is early still waits for the chain.
    expect(syncWorld(reached, facts(1, arrival, arrival - 5), 'vehicle', undefined)).toBe(reached);
  });

  it('keeps a player who drives into the area at the wheel when the trip ends (bug 140)', () => {
    const arrival = 1_040;
    const onRoad = syncWorld(standingAt(0, 1_000), facts(1, arrival, 1_004), 'vehicle', undefined);
    if (onRoad.trip === undefined) throw new Error('A trip is under way.');
    const reached: WorldView = { ...onRoad, trip: { ...onRoad.trip, reached: true } };
    const late = facts(1, arrival, arrival + 3);
    const driven = syncWorld(reached, late, 'vehicle', undefined, undefined, true);
    expect(driven).toMatchObject({ mode: 'driving', area: 1, trip: undefined });
    expect(driven.settled).toEqual({ location: 1, seenAt: arrival + 3 });
    // "Drive for me": on foot beside the vehicle parked at the landing, as before.
    expect(syncWorld(reached, late, 'vehicle', undefined, undefined, false).mode).toBe('onFoot');
    // Without the vehicle the chain alone ends the trip, on foot.
    expect(syncWorld(reached, late, 'chain', undefined, undefined, true).mode).toBe('onFoot');
    // A tow ends with the player on foot in Town whatever the wheel says.
    const towed: WorldView = { ...reached, trip: { ...onRoad.trip, reached: true, tow: true } };
    expect(syncWorld(towed, late, 'vehicle', undefined, undefined, true).mode).toBe('onFoot');
    // The first look after a reload stands the player on foot.
    const fresh = syncWorld(INITIAL_WORLD_VIEW, late, 'vehicle', undefined, undefined, true);
    expect(fresh.mode).toBe('onFoot');
  });

  it('keeps the mode the player chose while nothing happens on chain', () => {
    const atWheel: WorldView = { ...standingAt(0, 1_000), mode: 'driving' };
    const view = syncWorld(atWheel, facts(0, 900, 1_004), 'chain', undefined);
    expect(view.mode).toBe('driving');
    expect(view.settled).toEqual({ location: 0, seenAt: 1_004 });
    expect(syncWorld(view, facts(0, 900, 1_004), 'chain', undefined)).toBe(view);
  });

  it('settles at once when the chain moved on while the page was away', () => {
    const onRoad = syncWorld(standingAt(0, 1_000), facts(1, 1_040, 1_004), 'vehicle', undefined);
    // Back at the page an hour later: the player has since driven to City River and arrived.
    const view = syncWorld(onRoad, facts(3, 4_000, 4_600), 'vehicle', undefined);
    expect(view.area).toBe(3);
    expect(view.trip).toBeUndefined();
  });

  it('starts a new trip over one the vehicle still holds', () => {
    const onRoad = syncWorld(standingAt(0, 1_000), facts(1, 1_040, 1_004), 'vehicle', undefined);
    const next = syncWorld(onRoad, facts(0, 1_100, 1_070), 'vehicle', undefined);
    expect(next.trip?.to).toBe(0);
    expect(next.trip?.arrivalTime).toBe(1_100);
  });
});

describe('a trip started at the shore of its lake', () => {
  it('keeps the player on foot where it stands until the trip arrives', () => {
    const before = standingAt(0, 1_000);
    const arrival = 1_003 + travelSeconds(0, 1);
    const view = syncWorld(before, facts(1, arrival, 1_004), 'chain', undefined, 1);
    expect(view.mode).toBe('onFoot');
    expect(view.area).toBe(0);
    expect(view.trip).toBeUndefined();
    expect(view.hereTrip).toEqual({ to: 1, arrivalTime: arrival });
    // The next look at the same trip changes nothing, with or without the request.
    expect(syncWorld(view, facts(1, arrival, 1_010), 'chain', undefined)).toBe(view);
    expect(syncWorld(view, facts(1, arrival, 1_010), 'chain', undefined, 1)).toBe(view);
  });

  it('arrives at the lake once the minimum travel time has passed', () => {
    const arrival = 1_003 + travelSeconds(0, 1);
    const waiting = syncWorld(
      standingAt(0, 1_000),
      facts(1, arrival, 1_004),
      'chain',
      undefined,
      1,
    );
    const arrived = syncWorld(waiting, facts(1, arrival, arrival + 1), 'chain', undefined);
    expect(arrived).toEqual({
      mode: 'onFoot',
      area: 1,
      trip: undefined,
      settled: { location: 1, seenAt: arrival + 1 },
    });
    expect(arrived.hereTrip).toBeUndefined();
  });

  it('keeps a driver at the wheel when a trip sent on departure arrives (ADR 0018)', () => {
    const arrival = 1_003 + travelSeconds(0, 1);
    const driving: WorldView = { ...standingAt(0, 1_000), mode: 'driving' };
    const sent = syncWorld(driving, facts(1, arrival, 1_004), 'vehicle', undefined, 1, true);
    expect(sent).toMatchObject({ mode: 'driving', area: 0, trip: undefined });
    expect(sent.hereTrip).toEqual({ to: 1, arrivalTime: arrival });
    // The chain arrives while the player still drives on the road: the area changes, nobody moves.
    const arrived = syncWorld(
      sent,
      facts(1, arrival, arrival + 1),
      'vehicle',
      undefined,
      undefined,
      true,
    );
    expect(arrived).toMatchObject({ mode: 'driving', area: 1, trip: undefined });
    expect(arrived.hereTrip).toBeUndefined();
    // A walker stays on foot.
    const walking = syncWorld(
      syncWorld(standingAt(0, 1_000), facts(1, arrival, 1_004), 'vehicle', undefined, 1),
      facts(1, arrival, arrival + 1),
      'vehicle',
      undefined,
    );
    expect(walking).toMatchObject({ mode: 'onFoot', area: 1 });
  });

  it('drives a trip the request does not match, and never fakes the location', () => {
    const arrival = 1_003 + travelSeconds(0, 2);
    const other = syncWorld(standingAt(0, 1_000), facts(2, arrival, 1_004), 'chain', undefined, 1);
    expect(other.area).toBe('road');
    expect(other.hereTrip).toBeUndefined();
    // A trip to Town asked for at a Town counter keeps the player there too.
    const home = syncWorld(standingAt(1, 1_000), facts(0, arrival, 1_004), 'chain', undefined, 0);
    expect(home.area).toBe(1);
    expect(home.hereTrip).toEqual({ to: 0, arrivalTime: arrival });
    // Without the request a trip home is driven.
    const driven = syncWorld(standingAt(1, 1_000), facts(0, arrival, 1_004), 'chain', undefined);
    expect(driven.area).toBe('road');
  });
});

describe('resolveTrip', () => {
  it('tells a drive home from a tow by the time left, from where the player was seen', () => {
    const seen = standingAt(2, 2_000).settled;
    const drive = resolveTrip(facts(0, 2_003 + travelSeconds(2, 0), 2_004), seen, undefined);
    expect(drive).toMatchObject({ from: 2, tow: false, startedAt: 2_003 });

    const towArrival = 2_003 + tripSeconds(2, 0, true);
    const tow = resolveTrip(facts(0, towArrival, 2_004), seen, undefined);
    expect(tow).toMatchObject({ from: 2, tow: true, startedAt: 2_003 });
    // Trips are shorter than the age of a profile read (ADR 0018): the events confirm the start.
    expect([drive.known, tow.known]).toEqual([false, false]);
  });

  it('marks the start as a guess when the last sighting is too old to rule out other trips', () => {
    const seen = standingAt(2, 1_000).settled;
    const trip = resolveTrip(facts(0, 5_030, 5_000), seen, undefined);
    expect(trip.known).toBe(false);
  });

  it('guesses after a reload: from Town when the time left fits, else the shortest fit', () => {
    expect(resolveTrip(facts(3, 1_010, 1_000), undefined, undefined)).toMatchObject({
      from: 0,
      known: false,
      tow: false,
      startedAt: 1_010 - travelSeconds(0, 3),
    });
    // 35 seconds left to Quarry Lake: longer than from Town (30), so from Village Pond (39).
    expect(resolveTrip(facts(4, 1_035, 1_000), undefined, undefined)).toMatchObject({
      from: 1,
      known: false,
    });
    // 90 seconds left to Town: the tow from City River (98) is the shortest fit.
    expect(resolveTrip(facts(0, 1_090, 1_000), undefined, undefined)).toMatchObject({
      from: 3,
      tow: true,
      known: false,
    });
  });

  it('takes the start from the events when they match the trip', () => {
    const trip = facts(4, 1_150, 1_000);
    const start = { to: 4, arrivalTime: 1_150, from: 2, tow: false } as const;
    expect(resolveTrip(trip, undefined, start)).toMatchObject({
      from: 2,
      known: true,
      startedAt: 1_150 - travelSeconds(2, 4),
    });
    // The start of another trip is ignored.
    expect(resolveTrip(trip, undefined, { ...start, arrivalTime: 900 }).known).toBe(false);
  });

  it('corrects a guessed trip once its events are read, keeping the vehicle progress', () => {
    const guessed = syncWorld(INITIAL_WORLD_VIEW, facts(0, 1_100, 1_000), 'vehicle', undefined);
    expect(guessed.trip?.known).toBe(false);
    if (guessed.trip === undefined) throw new Error('A trip is under way.');
    const reached = { ...guessed, trip: { ...guessed.trip, reached: true } };
    const start = { to: 0, arrivalTime: 1_100, from: 1, tow: true } as const;
    const corrected = syncWorld(reached, facts(0, 1_100, 1_010), 'vehicle', start);
    expect(corrected.trip).toMatchObject({
      from: 1,
      tow: true,
      known: true,
      reached: true,
      startedAt: 1_100 - tripSeconds(1, 0, true),
    });
    // Another trip's start leaves the guess alone.
    expect(
      syncWorld(guessed, facts(0, 1_100, 1_010), 'vehicle', { ...start, arrivalTime: 1 }),
    ).toBe(guessed);
  });
});

describe('tripShare and tripPose', () => {
  it('run from the start of the road at departure to the landing at the arrival', () => {
    const seconds = travelSeconds(0, 1);
    const trip = resolveTrip(
      facts(1, 1_000 + seconds, 1_000),
      standingAt(0, 999).settled,
      undefined,
    );
    expect(tripShare(trip, 990)).toBe(0);
    expect(tripShare(trip, 1_000 + seconds / 2)).toBeCloseTo(0.5, 6);
    expect(tripShare(trip, 2_000)).toBe(1);

    expect(tripPose(trip, 990)).toMatchObject({ x: 0, z: 0 });
    const halfway = pointAlong(1, roadLength(1) / 2);
    const middle = tripPose(trip, 1_000 + seconds / 2);
    expect(middle.x).toBeCloseTo(halfway.x, 6);
    expect(middle.z).toBeCloseTo(halfway.z, 6);
    const landing = lakeSite(1).landing;
    expect(tripPose(trip, 2_000).x).toBeCloseTo(landing.x, 6);
  });

  it('place a reload mid trip at the share the chain time says, through the junction', () => {
    // A drive from Forest Lake to City River, a third of the way: still on the Forest road.
    const arrival = 2_000;
    const start = { to: 3, arrivalTime: arrival, from: 2, tow: false } as const;
    const trip = resolveTrip(facts(3, arrival, 1_000), undefined, start);
    const third = trip.startedAt + (arrival - trip.startedAt) / 3;
    const pose = tripPose(trip, third);
    const expected = pointAlong(2, roadLength(2) - (roadLength(2) + roadLength(3)) / 3);
    expect(pose.x).toBeCloseTo(expected.x, 6);
    expect(pose.z).toBeCloseTo(expected.z, 6);
  });
});

describe('focusOf', () => {
  it('turns the camera to the water or a counter while those panels are open', () => {
    expect(focusOf('fishing', false)).toBe('fishing');
    for (const panel of ['merchant', 'workshop', 'stall', 'board', 'museum'] as const) {
      expect(focusOf(panel, false)).toBe('counter');
    }
    for (const panel of ['inventory', 'journal', 'map', 'settings', 'season'] as const) {
      expect(focusOf(panel, false)).toBe('free');
    }
    expect(focusOf('fishing', true)).toBe('free');
    expect(focusOf(undefined, false)).toBe('free');
  });
});

describe('the vehicle stays put while a trip is sent, mined, and read again (New C)', () => {
  const arrival = 1_003 + travelSeconds(0, 1);
  const driving: WorldView = { ...standingAt(0, 1_000), mode: 'driving' };

  it('keeps a driver at the wheel when a departure trip is first seen after its arrival', () => {
    // The receipt came late: the first read that shows the trip is already past the arrival.
    const late = syncWorld(driving, facts(1, arrival, arrival + 5), 'vehicle', undefined, 1, true);
    expect(late).toMatchObject({ mode: 'driving', area: 1, trip: undefined });
    // A walker who asked the trip at the shore stays on foot where it stands.
    const walker = syncWorld(
      standingAt(0, 1_000),
      facts(1, arrival, arrival + 5),
      'chain',
      undefined,
      1,
    );
    expect(walker).toMatchObject({ mode: 'onFoot', area: 1, trip: undefined });
  });

  it('never puts the player on the road for a stale read between two looks at a here trip', () => {
    const fresh = facts(1, arrival, 1_004);
    const sent = syncWorld(driving, fresh, 'vehicle', undefined, 1, true);
    expect(sent.hereTrip).toEqual({ to: 1, arrivalTime: arrival });
    const mark = nextTripMark(fresh, undefined);
    // A node a block behind still shows Town and the old arrival.
    const stale = facts(0, 900, 1_006);
    const guarded = newestFacts(stale, mark);
    expect(guarded).toMatchObject({ location: 1, arrivalTime: arrival, now: 1_006 });
    expect(nextTripMark(stale, mark)).toBe(mark);
    expect(syncWorld(sent, guarded, 'vehicle', undefined, undefined, true)).toBe(sent);
    // The next fresh read changes nothing either: no jump onto the road and back.
    expect(syncWorld(sent, facts(1, arrival, 1_008), 'vehicle', undefined, undefined, true)).toBe(
      sent,
    );
  });

  it('follows a newer trip at once', () => {
    const mark = nextTripMark(facts(1, arrival, 1_004), undefined);
    const next = facts(2, arrival + 100, arrival + 10);
    expect(newestFacts(next, mark)).toBe(next);
    expect(nextTripMark(next, mark)).toEqual({ location: 2, arrivalTime: arrival + 100 });
  });

  it('only drives a trip that was not asked to keep the player where it is', () => {
    // A map trip (no request) is the one case the world moves the vehicle onto the road.
    const map = syncWorld(driving, facts(1, arrival, 1_004), 'vehicle', undefined, undefined, true);
    expect(map.area).toBe('road');
  });
});
