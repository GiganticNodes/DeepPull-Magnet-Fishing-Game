import { travelSeconds, type LocationId } from '@deeppull/game-data';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { usePlayerStore } from '../../state/player-store.ts';
import { useWorldStore } from '../../state/world-store.ts';
import {
  resetIntent,
  startIntent,
  stepIntent,
  type DepartureIntent,
} from '../departure/departure-intent.ts';
import { departureToSend } from '../departure/departure-send.ts';
import type { Traveler } from '../travel.ts';
import { pointAlong, tripLength, tripPoint, type Place } from '../world-layout.ts';
import type { ChainFacts, Trip } from '../world-sync.ts';
import { setOff, useDriveStore } from './drive-store.ts';
import { arrivalPanel, arrivalPanelOf, autoDriveAtStart, sameTrip } from './map-trip.ts';
import { parkingPose } from './route.ts';
import { bodyModeOf, drivePhase, placementFor, type DrivePhase } from './trip-machine.ts';
import { DRIVE_METERS_PER_SECOND, TOW_TRUCK, VEHICLE_SPECS } from './vehicle-specs.ts';

const CAR = VEHICLE_SPECS[1];
/** The chain time at which the player stands arrived at Village Pond. */
const T0 = 10_000;

const TRIP: Trip = {
  from: 1,
  to: 0,
  startedAt: T0,
  arrivalTime: T0 + travelSeconds(1, 0),
  tow: false,
  known: true,
  reached: false,
};

function facts(location: LocationId, arrivalTime: number, now: number): ChainFacts {
  return { location, vehicleClass: 1, arrivalTime, now, observedAt: now };
}

/** The world store, the drive store, and the player store as at Village Pond, arrived. */
function atPond(): void {
  useWorldStore.getState().reset();
  useDriveStore.setState({ departure: undefined, autoDrive: false, arrival: undefined });
  usePlayerStore.setState({ panel: undefined });
  useWorldStore.getState().setArrivalGate('vehicle');
  useWorldStore.getState().sync(facts(1, T0 - 60, T0 - 1), undefined, 0);
}

/** What the vehicle does now, as `stepVehicle` reads it. */
function phaseNow(): DrivePhase {
  const world = useWorldStore.getState();
  return drivePhase(world.area, world.trip, useDriveStore.getState().departure);
}

function bodyNow(): string {
  return bodyModeOf(phaseNow(), useWorldStore.getState().mode, useDriveStore.getState().autoDrive);
}

/** The map's "Drive to Town" from Village Pond: sets off, and the chain mines the trip. */
async function driveToTown(ok = true): Promise<void> {
  usePlayerStore.getState().openPanel('map');
  const outcome = await setOff({ from: 1, to: 0, vehicleClass: 1, tow: false }, () => {
    // While `travel` is on its way the vehicle waits at the start of the route.
    expect(phaseNow().kind).toBe('waiting');
    expect(bodyNow()).toBe('hold');
    return Promise.resolve({ ok });
  });
  // `MapScreen` closes the map as the trip starts.
  if (outcome.ok && usePlayerStore.getState().panel === 'map') {
    usePlayerStore.setState({ panel: undefined });
  }
  if (outcome.ok) useWorldStore.getState().sync(facts(0, TRIP.arrivalTime, T0 + 0.5), undefined, 0);
}

describe('map trip rules (bug 146)', () => {
  it('promises the merchant in Town and fishing at a lake', () => {
    expect(arrivalPanelOf(0)).toBe('merchant');
    expect(arrivalPanelOf(1)).toBe('fishing');
    expect(arrivalPanelOf(4)).toBe('fishing');
  });

  it('turns "Drive for me" on for a trip on the road, never for a tow', () => {
    expect(autoDriveAtStart(TRIP)).toBe(true);
    expect(autoDriveAtStart({ ...TRIP, tow: true })).toBe(false);
  });

  it('tells a new trip from the same trip seen again', () => {
    expect(sameTrip(TRIP, { ...TRIP, reached: true, known: false })).toBe(true);
    expect(sameTrip(TRIP, { ...TRIP, arrivalTime: TRIP.arrivalTime + 1 })).toBe(false);
    expect(sameTrip(TRIP, undefined)).toBe(false);
    expect(sameTrip(undefined, undefined)).toBe(true);
  });

  it('opens the promised counter at the destination only, over no open panel', () => {
    const promise = { to: 0, panel: 'merchant' } as const;
    expect(arrivalPanel(promise, 0, undefined)).toBe('merchant');
    // A map the player opened on the road stays open (bug 162).
    expect(arrivalPanel(promise, 0, 'map')).toBeUndefined();
    expect(arrivalPanel(promise, 0, 'inventory')).toBeUndefined();
    expect(arrivalPanel(promise, 3, undefined)).toBeUndefined();
    expect(arrivalPanel(undefined, 0, undefined)).toBeUndefined();
  });
});

describe('the map\'s "Drive to Town" from Village Pond (bug 146)', () => {
  beforeEach(atPond);
  afterEach(() => {
    useWorldStore.getState().reset();
    usePlayerStore.setState({ panel: undefined });
  });

  it('drives itself to the Town landing, ends the trip, and opens the merchant', async () => {
    expect(phaseNow()).toEqual({ kind: 'parked', location: 1 });
    await driveToTown();

    // The trip is on the road and "Drive for me" follows it: nobody has to steer.
    const world = useWorldStore.getState();
    expect(world.area).toBe('road');
    expect(world.mode).toBe('driving');
    expect(useDriveStore.getState().departure).toBeUndefined();
    expect(useDriveStore.getState().autoDrive).toBe(true);
    expect(phaseNow().kind).toBe('driving');
    expect(bodyNow()).toBe('follow');
    // On the road the merchant waits: nothing is open yet.
    expect(usePlayerStore.getState().panel).toBeUndefined();

    // The chain's arrival passes long before the vehicle gets there: the trip lasts.
    useWorldStore.getState().sync(facts(0, TRIP.arrivalTime, TRIP.arrivalTime + 5), undefined, 0);
    expect(useWorldStore.getState().area).toBe('road');
    expect(usePlayerStore.getState().panel).toBeUndefined();

    // The vehicle reaches Town, and the next look at the chain shows the arrival.
    const driving = phaseNow();
    useWorldStore.getState().reachDestination();
    expect(useDriveStore.getState().autoDrive).toBe(true);
    useWorldStore.getState().sync(facts(0, TRIP.arrivalTime, TRIP.arrivalTime + 50), undefined, 0);
    const arrived = useWorldStore.getState();
    expect(arrived.area).toBe(0);
    expect(arrived.trip).toBeUndefined();
    expect(arrived.mode).toBe('onFoot');
    expect(phaseNow()).toEqual({ kind: 'parked', location: 0 });
    expect(bodyNow()).toBe('hold');
    // "Drive for me" ends with the trip, and the merchant opens.
    expect(useDriveStore.getState().autoDrive).toBe(false);
    expect(useDriveStore.getState().arrival).toBeUndefined();
    expect(usePlayerStore.getState().panel).toBe('merchant');

    // The vehicle stands at the Town landing, the player beside it.
    const placement = placementFor(driving, phaseNow(), TRIP.arrivalTime + 50, CAR, TOW_TRUCK);
    if (placement.kind !== 'place') throw new Error('The vehicle is parked at the landing.');
    const landing = parkingPose(0);
    expect(placement.pose.x).toBeCloseTo(landing.x, 6);
    expect(placement.pose.z).toBeCloseTo(landing.z, 6);
  });

  it('lets the player take the wheel and keeps it, then still opens the merchant', async () => {
    await driveToTown();
    useDriveStore.getState().setAutoDrive(false);
    expect(bodyNow()).toBe('drive');
    // The same trip seen again (resolved, reached) never turns "Drive for me" back on.
    useWorldStore.getState().reachDestination();
    expect(useDriveStore.getState().autoDrive).toBe(false);
    useWorldStore.getState().setHandDriving(true);
    useWorldStore.getState().sync(facts(0, TRIP.arrivalTime, TRIP.arrivalTime + 20), undefined, 0);
    expect(useWorldStore.getState().mode).toBe('driving');
    expect(useWorldStore.getState().area).toBe(0);
    expect(usePlayerStore.getState().panel).toBe('merchant');
  });

  it('keeps a panel the player opened on the road', async () => {
    await driveToTown();
    usePlayerStore.getState().openPanel('inventory');
    useWorldStore.getState().reachDestination();
    useWorldStore.getState().sync(facts(0, TRIP.arrivalTime, TRIP.arrivalTime + 50), undefined, 0);
    expect(usePlayerStore.getState().panel).toBe('inventory');
    expect(useDriveStore.getState().arrival).toBeUndefined();
  });

  it('forgets the promise when the transaction fails, and the vehicle goes back', async () => {
    await driveToTown(false);
    expect(useDriveStore.getState().departure).toBeUndefined();
    expect(useDriveStore.getState().arrival).toBeUndefined();
    expect(useDriveStore.getState().autoDrive).toBe(false);
    expect(phaseNow()).toEqual({ kind: 'parked', location: 1 });
    expect(usePlayerStore.getState().panel).toBe('map');
  });

  it('lets the tow truck pull the vehicle and opens the merchant at the end', async () => {
    const outcome = await setOff({ from: 1, to: 0, vehicleClass: 1, tow: true }, () =>
      Promise.resolve({ ok: true }),
    );
    expect(outcome.ok).toBe(true);
    const towArrival = T0 + 7 * travelSeconds(1, 0);
    useWorldStore.getState().sync(facts(0, towArrival, T0 + 0.5), undefined, 0);
    expect(useWorldStore.getState().trip?.tow).toBe(true);
    expect(useDriveStore.getState().autoDrive).toBe(false);
    expect(bodyNow()).toBe('tow');
    useWorldStore.getState().reachDestination();
    useWorldStore.getState().sync(facts(0, towArrival, towArrival + 1), undefined, 0);
    expect(usePlayerStore.getState().panel).toBe('merchant');
  });
});

describe('the departure trigger during and after a map trip (ADR 0018, bug 146)', () => {
  const AT_POND: Traveler = {
    location: 1,
    vehicleClass: 1,
    magnetLevel: [1, 1, 0, 0],
    fuel: [0, 0, 0, 0],
  };
  const IN_TOWN: Traveler = { ...AT_POND, location: 0 };

  /** One look of the trigger: the intent after `point`, and what it would send. */
  function look(
    intent: DepartureIntent | undefined,
    point: Place,
    at: number,
    traveler: Traveler,
    now: number,
    busy: boolean,
  ): { intent: DepartureIntent; sent: LocationId | undefined } {
    const sample = { ...point, at, mover: 'drive' as const };
    const next =
      intent === undefined
        ? startIntent(traveler.location as LocationId, sample)
        : stepIntent(intent, sample, traveler.location as LocationId);
    const sent = departureToSend({
      desire: next.desire,
      traveler,
      arrivalTime: TRIP.arrivalTime,
      now,
      ended: false,
      busy,
      failure: undefined,
    });
    return { intent: next, sent };
  }

  it('sends no second travel while "Drive for me" takes the map trip to Town, nor after', () => {
    // The trigger saw the player at the pond; the map's travel moved the chain to Town.
    const landing = parkingPose(1);
    let intent = look(undefined, landing, 0, AT_POND, T0 - 1, false).intent;
    intent = resetIntent(intent, 0);
    const sent: LocationId[] = [];
    const length = tripLength(1, 0);
    // The follow at the normal pace, sampled every 0.2 s as the trigger does.
    const step = DRIVE_METERS_PER_SECOND * 0.2;
    for (let meters = 0, at = 0.2; meters <= length; meters += step, at += 0.2) {
      const now = T0 + at;
      // The trip is under way until the vehicle reaches Town: the trigger is busy.
      const result = look(intent, tripPoint(1, 0, meters), at, IN_TOWN, now, true);
      intent = result.intent;
      if (result.sent !== undefined) sent.push(result.sent);
      // Even without the busy flag the intent names Town, where the chain has the player.
      expect(intent.desire).toBe(0);
    }
    // Arrived: the trigger is free again ("Drive for me" is off), and there is nothing to send.
    const town = parkingPose(0);
    const after = look(intent, town, 200, IN_TOWN, TRIP.arrivalTime + 60, false);
    expect(after.sent).toBeUndefined();
    expect(sent).toEqual([]);
  });

  it('sends exactly one travel when the player then drives off to the pond by hand', () => {
    let intent = look(undefined, parkingPose(0), 0, IN_TOWN, TRIP.arrivalTime + 60, false).intent;
    const sent: LocationId[] = [];
    let at = 0;
    for (let meters = 0; meters <= 300; meters += 4) {
      at += 4 / 25;
      const now = TRIP.arrivalTime + 60 + at;
      // One send, then the transaction on its way keeps the trigger busy.
      const result = look(intent, pointAlong(1, meters), at, IN_TOWN, now, sent.length > 0);
      intent = result.intent;
      if (result.sent !== undefined) sent.push(result.sent);
    }
    expect(sent).toEqual([1]);
  });
});
