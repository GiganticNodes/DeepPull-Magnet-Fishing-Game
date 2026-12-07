import { LAKE_IDS, TOWN, travelSeconds, type LakeId, type LocationId } from '@deeppull/game-data';
import { describe, expect, it } from 'vitest';

import { RUN_SPEED } from '../../entities/player/pace.ts';
import { VEHICLE_SPECS } from '../driving/vehicle-specs.ts';
import {
  LAKE_AREA_RADIUS_METERS,
  TOWN_RADIUS_METERS,
  lakeSite,
  pointAlong,
  roadLength,
  type Place,
} from '../world-layout.ts';
import {
  DRIVE_APPROACH_METERS,
  MINING_ALLOWANCE_SECONDS,
  approachMeters,
  startIntent,
  stepIntent,
  resetIntent,
  type DepartureIntent,
  type Mover,
} from './departure-intent.ts';
import { AREA_LEAVE_SLACK_METERS, edgeDistance, zoneAt } from './departure-zones.ts';
import { ARRIVAL_GRACE_SECONDS } from './departure-send.ts';

/** A drive or walk along points, sampled every 0.2 s at `speed`, from `location` on chain. */
function travel(
  points: readonly Place[],
  mover: Mover,
  location: LocationId,
  speed: number,
  start?: DepartureIntent,
): { intent: DepartureIntent; desires: { desire: LocationId; at: Place }[] } {
  const desires: { desire: LocationId; at: Place }[] = [];
  let at = 0;
  let intent = start;
  let previous: Place | undefined;
  for (const point of points) {
    if (previous !== undefined)
      at += Math.hypot(point.x - previous.x, point.z - previous.z) / speed;
    previous = point;
    const sample = { ...point, at, mover };
    const next =
      intent === undefined ? startIntent(location, sample) : stepIntent(intent, sample, location);
    if (intent !== undefined && next.desire !== intent.desire) {
      desires.push({ desire: next.desire, at: point });
    }
    intent = next;
  }
  if (intent === undefined) throw new Error('No samples.');
  return { intent, desires };
}

/** Points along a road every `step` meters, from `from` to `to` meters (either way). */
function along(lakeId: LakeId, from: number, to: number, step = 4): Place[] {
  const count = Math.ceil(Math.abs(to - from) / step);
  return Array.from({ length: count + 1 }, (_, index) =>
    pointAlong(lakeId, from + ((to - from) * index) / count),
  );
}

/** From the junction out onto the water side of the landing (inside the lake's area). */
function intoLake(lakeId: LakeId): Place[] {
  const site = lakeSite(lakeId);
  const end = roadLength(lakeId);
  return [
    ...along(lakeId, 0, end),
    { x: (site.landing.x + site.center.x) / 2, z: (site.landing.z + site.center.z) / 2 },
  ];
}

describe('departure intent (ADR 0018)', () => {
  it.each(LAKE_IDS)(
    'drives out of Town onto the road of lake %i: that lake, just past the edge',
    (lakeId) => {
      const { desires } = travel(along(lakeId, 0, 300), 'drive', 0, 30);
      expect(desires.map((entry) => entry.desire)).toEqual([lakeId]);
      const first = desires[0];
      if (first === undefined) throw new Error('No desire.');
      expect(edgeDistance(0, first.at)).toBeGreaterThan(AREA_LEAVE_SLACK_METERS - 0.01);
      expect(edgeDistance(0, first.at)).toBeLessThan(AREA_LEAVE_SLACK_METERS + 5);
    },
  );

  it.each(LAKE_IDS)('drives out of lake %i toward the junction: Town', (lakeId) => {
    const out = [...intoLake(lakeId)].reverse();
    const { desires } = travel(out, 'drive', lakeId, 30);
    expect(desires.map((entry) => entry.desire)).toEqual([0]);
  });

  it('drives from Village Pond to Forest Lake: Town at the pond, Forest Lake past the junction', () => {
    const route = [...[...intoLake(1)].reverse(), ...along(2, 0, 400)];
    const { desires } = travel(route, 'drive', 1, 30);
    expect(desires.map((entry) => entry.desire)).toEqual([0, 2]);
  });

  it('changes its mind: out toward the pond, a U-turn, back into Town', () => {
    const route = [...along(1, 0, 400), ...along(1, 400, 0)];
    const { desires } = travel(route, 'drive', 0, 25);
    expect(desires.map((entry) => entry.desire)).toEqual([1, 0]);
    // The U-turn is caught on the way in, before the Town edge.
    const back = desires[1];
    if (back === undefined) throw new Error('No return.');
    expect(edgeDistance(0, back.at)).toBeGreaterThan(0);
    expect(edgeDistance(0, back.at)).toBeLessThanOrEqual(DRIVE_APPROACH_METERS);
  });

  it('takes another branch at the junction after setting off on one', () => {
    const route = [...along(1, 0, 200), ...along(1, 200, 0), ...along(3, 0, 300)];
    const { desires } = travel(route, 'drive', 0, 25);
    expect(desires.map((entry) => entry.desire)).toEqual([1, 0, 3]);
  });

  it('never moves while the player drives around inside Town or along one road', () => {
    const inTown = Array.from({ length: 200 }, (_, index) => ({
      x: Math.cos(index / 10) * 80,
      z: Math.sin(index / 10) * 80,
    }));
    expect(travel(inTown, 'drive', 0, 10).desires).toEqual([]);
    const midRoad = [...along(4, 600, 900), ...along(4, 900, 600)];
    const start = startIntent(4, { ...pointAlong(4, 600), at: 0, mover: 'drive' });
    expect(travel(midRoad, 'drive', 4, 20, { ...start, desire: 4 }).desires).toEqual([]);
  });

  it('turns at the edge of an area without crossing back and forth', () => {
    const edge = TOWN_RADIUS_METERS;
    const wobble = Array.from({ length: 60 }, (_, index) =>
      pointAlong(1, edge - 3 + (index % 2) * 8),
    );
    expect(travel(wobble, 'drive', 0, 5).desires).toEqual([]);
  });

  it('never sends on load: the desire starts at the chain place, wherever the player stands', () => {
    const intent = startIntent(1, { ...pointAlong(1, 400), at: 0, mover: 'drive' });
    expect(intent.desire).toBe(1);
    expect(resetIntent(intent, 0).desire).toBe(0);
  });

  it('lets a walker leave Town without a trip, and sets off once it closes in on the lake', () => {
    const { desires } = travel(intoLake(1), 'walk', 0, RUN_SPEED);
    expect(desires.map((entry) => entry.desire)).toEqual([1]);
    const set = desires[0];
    if (set === undefined) throw new Error('No desire.');
    const expected = approachMeters('walk', 0, 1);
    expect(edgeDistance(1, set.at)).toBeLessThanOrEqual(expected);
    expect(edgeDistance(1, set.at)).toBeGreaterThan(expected - 10);
  });

  it.each(LAKE_IDS)(
    'gives a running walker to lake %i the chain time and a mined block before the edge',
    (lakeId) => {
      const meters = approachMeters('walk', 0, lakeId);
      expect(meters / RUN_SPEED).toBeGreaterThanOrEqual(
        travelSeconds(0, lakeId) + MINING_ALLOWANCE_SECONDS,
      );
    },
  );

  it('sets off for a lake reached across the fields when it closes in on it', () => {
    const site = lakeSite(2);
    const from = { x: site.center.x - 600, z: site.center.z + 200 };
    const steps = 150;
    const route = Array.from({ length: steps + 1 }, (_, index) => ({
      x: from.x + ((site.center.x - from.x) * index) / steps,
      z: from.z + ((site.center.z - from.z) * index) / steps,
    }));
    const start = startIntent(0, { ...from, at: 0, mover: 'drive' });
    const { desires } = travel(route, 'drive', 0, 20, start);
    expect(desires.map((entry) => entry.desire)).toEqual([2]);
    const set = desires[0];
    if (set === undefined) throw new Error('No desire.');
    expect(edgeDistance(2, set.at)).toBeLessThanOrEqual(DRIVE_APPROACH_METERS);
  });

  it('knows the zones: Town, every lake, every road, the fields', () => {
    expect(zoneAt({ x: 0, z: 0 }).kind).toBe('town');
    for (const lakeId of LAKE_IDS) {
      expect(zoneAt(lakeSite(lakeId).center)).toEqual({ kind: 'lake', lakeId });
      const road = zoneAt(pointAlong(lakeId, roadLength(lakeId) / 2));
      expect(road).toMatchObject({ kind: 'road', lakeId });
    }
    expect(zoneAt({ x: 600, z: 600 }).kind).toBe('wild');
    expect(LAKE_AREA_RADIUS_METERS).toBeGreaterThan(0);
  });
});

/**
 * The arrival with no wait (ADR 0018): from the trigger point, a driver flat out reaches the
 * destination's area after the chain's arrival time, on every road and both ways. The fastest
 * vehicle's top speed is measured on Rapier in `driving-dynamics.test.ts`; a descent is capped at
 * 1.2 times it. The local chain mines at once; `ARRIVAL_GRACE_SECONDS` stands for the block.
 */
describe('arrival at full speed', () => {
  const top = Math.max(...Object.values(VEHICLE_SPECS).map((spec) => spec.topSpeed));
  const cap = 1.2 * top;

  function triggerMeters(lakeId: LakeId): { out: number; home: number } {
    const steps = along(lakeId, 0, roadLength(lakeId), 1);
    const out = travel(steps, 'drive', 0, top).desires[0];
    const back = travel([...steps].reverse(), 'drive', lakeId, top).desires[0];
    if (out === undefined || back === undefined) throw new Error('No trigger.');
    const metersOf = (place: Place) =>
      steps.findIndex((point) => Math.hypot(point.x - place.x, point.z - place.z) < 0.6);
    return { out: metersOf(out.at), home: metersOf(back.at) };
  }

  function entryMeters(lakeId: LakeId): { lake: number; town: number } {
    const steps = along(lakeId, 0, roadLength(lakeId), 1);
    const lake = steps.findIndex((point) => edgeDistance(lakeId, point) <= 0);
    const town = steps.findLastIndex((point) => edgeDistance(0, point) <= 0);
    return { lake, town };
  }

  it.each(LAKE_IDS)('Town to lake %i and back: the chain arrives first', (lakeId) => {
    const trigger = triggerMeters(lakeId);
    const entry = entryMeters(lakeId);
    const chain = travelSeconds(0, lakeId) + ARRIVAL_GRACE_SECONDS;
    const outbound = (entry.lake - trigger.out) / cap;
    const inbound = (trigger.home - entry.town) / cap;
    expect(outbound).toBeGreaterThan(chain);
    expect(inbound).toBeGreaterThan(chain);
  });

  it('lake to lake through the junction: Town is reached on chain before the next branch', () => {
    for (const from of LAKE_IDS) {
      for (const to of LAKE_IDS) {
        if (from === to) continue;
        const home = triggerMeters(from).home;
        const branch = triggerMeters(to).out;
        expect((home + branch) / cap).toBeGreaterThan(
          travelSeconds(from, 0) + ARRIVAL_GRACE_SECONDS,
        );
      }
    }
    expect(TOWN.id).toBe(0);
  });
});
