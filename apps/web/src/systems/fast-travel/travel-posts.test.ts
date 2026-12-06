import { LAKE_IDS, type LocationId } from '@deeppull/game-data';
import { describe, expect, it } from 'vitest';

import { lakeWaterAt } from '../../screens/map/points-of-interest.ts';
import {
  BENCH_POSES,
  FUEL_PUMP_POSES,
  LAMP_POSES,
  TOWN_BUILDINGS,
  TOWN_CHARACTER_POSES,
  TOWN_SPAWN,
  footprintCorners,
} from '../../scenes/town/town-layout.ts';
import { TOWN_PARKING } from '../driving/route.ts';
import { clearOfDressing } from '../placement/dressing.ts';
import { clearOfLots, insideConvex } from '../placement/roadside-lots.ts';
import { accessClearance } from '../placement/world-access.ts';
import { FOREIGN_AREA_MARGIN_METERS } from '../player/walk-bounds.ts';
import { groundHeight } from '../terrain/ground.ts';
import { clearOfFurniture } from '../terrain/scatter.ts';
import { areaAt, areaRadius, nearChannel, placeOf, roadEdgeDistance } from '../world-layout.ts';
import {
  ARRIVAL_METERS,
  POST_REACH_METERS,
  TRAVEL_POSTS,
  TRAVEL_POST_IDS,
  isTravelPostId,
  travelPostById,
  travelPostNear,
} from './travel-posts.ts';

/** The spread of the ground height around a point, in meters. */
function slope(x: number, z: number, radius: number): number {
  const heights = [groundHeight(x, z)];
  for (let step = 0; step < 8; step += 1) {
    const angle = (step / 8) * Math.PI * 2;
    heights.push(groundHeight(x + Math.cos(angle) * radius, z + Math.sin(angle) * radius));
  }
  return Math.max(...heights) - Math.min(...heights);
}

/** Why a disc of the world is taken, or undefined when it is free to stand something on. */
function blocker(x: number, z: number, radius: number): string | undefined {
  if (!clearOfDressing(x, z, radius)) return 'dressing';
  if (!clearOfLots(x, z, radius)) return 'lots';
  if (accessClearance(x, z, radius + 1) < radius + 0.5) return 'access';
  if (!clearOfFurniture(x, z, radius)) return 'scatter';
  if (nearChannel(x, z, 4)) return 'channel';
  if (lakeWaterAt(x, z) !== undefined) return 'water';
  for (const building of TOWN_BUILDINGS) {
    const corners = footprintCorners(building, radius + 1).map((corner) => ({
      x: corner.x,
      z: corner.z,
      y: 0,
    }));
    if (insideConvex(corners, x, z)) return `building ${building.id}`;
  }
  const things = [
    ...LAMP_POSES,
    ...BENCH_POSES,
    ...FUEL_PUMP_POSES,
    ...Object.values(TOWN_CHARACTER_POSES),
    TOWN_SPAWN,
  ];
  if (things.some((thing) => Math.hypot(thing.x - x, thing.z - z) < radius + 2.5)) {
    return 'town furniture';
  }
  return undefined;
}

/** True when the walk keeps a player out of `(x, z)` while the chain has it at `location`. */
function closedFor(location: LocationId, x: number, z: number): boolean {
  return ([0, ...LAKE_IDS] as LocationId[]).some((place) => {
    if (place === location) return false;
    const center = placeOf(place);
    return Math.hypot(x - center.x, z - center.z) < areaRadius(place) + FOREIGN_AREA_MARGIN_METERS;
  });
}

describe('travel posts', () => {
  it('has one post per id, in the order of the ids', () => {
    expect(TRAVEL_POSTS.map((post) => post.id)).toEqual([...TRAVEL_POST_IDS]);
    for (const id of TRAVEL_POST_IDS) expect(travelPostById(id).id).toBe(id);
    expect(isTravelPostId('town')).toBe(true);
    expect(isTravelPostId('nowhere')).toBe(false);
    expect(isTravelPostId(3)).toBe(false);
  });

  it('puts a post in Town, at the road end of every lake, and on two road hubs', () => {
    expect(travelPostById('town').location).toBe(0);
    expect(
      TRAVEL_POSTS.filter((post) => post.location !== undefined && post.location !== 0).map(
        (post) => post.location,
      ),
    ).toEqual([...LAKE_IDS]);
    expect(TRAVEL_POSTS.filter((post) => post.location === undefined)).toHaveLength(2);
  });

  it('stands every post on free, level ground beside the road, out of the water', () => {
    for (const post of TRAVEL_POSTS) {
      const { x, z } = post.pose;
      expect(blocker(x, z, 1.4), post.id).toBeUndefined();
      expect(roadEdgeDistance(x, z), post.id).toBeGreaterThan(1.2);
      expect(slope(x, z, 1), post.id).toBeLessThan(0.35);
    }
  });

  it('keeps the posts of the lakes and the roads outside every area, and Town inside its own', () => {
    for (const post of TRAVEL_POSTS) {
      const area = areaAt(post.pose.x, post.pose.z);
      expect(area, post.id).toBe(post.location === 0 ? 0 : undefined);
    }
  });

  it('lets a player reach every post on foot before traveling to its place', () => {
    // The arrival spot is within reach of the post. It must be open on foot for a player whom
    // the chain still puts at Town, except the Town post itself, which a new player starts by.
    for (const post of TRAVEL_POSTS) {
      const { arrival, pose } = post;
      expect(Math.hypot(arrival.x - pose.x, arrival.z - pose.z)).toBeCloseTo(ARRIVAL_METERS, 6);
      expect(ARRIVAL_METERS).toBeLessThan(POST_REACH_METERS);
      expect(closedFor(0, arrival.x, arrival.z), post.id).toBe(false);
      if (post.location !== undefined) {
        expect(closedFor(post.location, arrival.x, arrival.z), post.id).toBe(false);
      }
    }
  });

  it('gives the player a free arrival spot off the traffic lanes', () => {
    for (const post of TRAVEL_POSTS) {
      const { x, z } = post.arrival;
      expect(lakeWaterAt(x, z), post.id).toBeUndefined();
      expect(slope(x, z, 0.6), post.id).toBeLessThan(0.35);
      expect(clearOfDressing(x, z, 0.5), post.id).toBe(true);
      expect(clearOfFurniture(x, z, 0.5), post.id).toBe(true);
    }
  });

  it('parks the vehicle on free ground beside the road, outside the lakes', () => {
    for (const post of TRAVEL_POSTS.filter((candidate) => candidate.id !== 'town')) {
      const { x, z } = post.parking;
      expect(blocker(x, z, 2.5), post.id).toBeUndefined();
      expect(roadEdgeDistance(x, z), post.id).toBeGreaterThan(1);
      expect(areaAt(x, z), post.id).toBeUndefined();
    }
  });

  it('keeps the Town post and its arrival spot clear of the vehicle waiting in Town', () => {
    const town = travelPostById('town');
    expect(town.parking).toEqual(TOWN_PARKING);
    // The parked vehicle covers about 2.4 by 5.2 m around its spot, pointing along z.
    for (const point of [town.pose, town.arrival]) {
      const gap = Math.max(
        Math.abs(point.x - TOWN_PARKING.x) - 1.2,
        Math.abs(point.z - TOWN_PARKING.z) - 2.6,
      );
      expect(gap).toBeGreaterThan(1.5);
    }
  });

  it('finds the post within reach of a point', () => {
    const post = travelPostById('forest-camp');
    expect(travelPostNear(post.arrival.x, post.arrival.z, POST_REACH_METERS)?.id).toBe(
      'forest-camp',
    );
    expect(travelPostNear(post.pose.x + 50, post.pose.z, POST_REACH_METERS)).toBeUndefined();
  });
});
