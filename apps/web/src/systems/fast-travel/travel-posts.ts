import { LAKE_IDS, lakeById, type LakeId, type LocationId } from '@deeppull/game-data';

import { TOWN_PARKING } from '../driving/route.ts';
import {
  forwardOf,
  headingOf,
  pointAlong,
  roadLength,
  type Place,
  type Pose,
} from '../world-layout.ts';

/**
 * The travel posts (ADR 0011): roofed map boards the player walks up to and marks ("Mark this
 * spot"), and can then travel back to from the map. One stands on the Town square, one at the
 * road end of each lake (just outside the lake's area, so a player on foot can reach it before
 * traveling there), and two at hubs of the long roads. Where they stand is presentation, like
 * the dressing and the signposts: derived from the public layout of the roads, never a rule of
 * the game, so it lives here and not in `@deeppull/game-data`. What a post may lead to on chain
 * is its `location`: Town or a lake needs the normal `travel` transaction and its minimum travel
 * time when the chain has the player elsewhere; a road post needs nothing from the chain. Pure;
 * public layout only.
 */

export const TRAVEL_POST_IDS = [
  'town',
  'village-pond',
  'forest-lake',
  'city-river',
  'quarry-lake',
  'forest-camp',
  'fuel-stop',
] as const;

export type TravelPostId = (typeof TRAVEL_POST_IDS)[number];

export interface TravelPost {
  readonly id: TravelPostId;
  /** The name the map, the prompt, and the toast show. */
  readonly name: string;
  /**
   * The place the chain must have the player at for this post: Town or a lake. Undefined for a
   * post on the road between places, which the chain never needs to know about.
   */
  readonly location: LocationId | undefined;
  /** Where the post stands; the map board faces along `heading`. */
  readonly pose: Pose;
  /** Where the player stands after traveling here: in front of the post, facing `heading`. */
  readonly arrival: Pose;
  /** Where the player's vehicle is parked after traveling here. */
  readonly parking: Pose;
}

/** How far in front of its post the player stands after traveling there, in meters. */
export const ARRIVAL_METERS = 1.8;
/** How close the player walks up to a post to use it, in meters. */
export const POST_REACH_METERS = 2.4;
/** Half the side of the post's footing, for its collider and its clearance, in meters. */
export const POST_HALF_METERS = 0.19;
/** Half the width of the roof and the board, the widest part of the post, in meters. */
export const POST_HALF_WIDTH_METERS = 0.31;
/** Height of the post to the ridge, in meters. */
export const POST_HEIGHT_METERS = 2.05;

/** A point beside a road: `offset` meters from its center line, on `side` (1 left, -1 right). */
function beside(lakeId: LakeId, meters: number, side: 1 | -1, offset: number): Place & Pose {
  const point = pointAlong(lakeId, meters);
  const forward = forwardOf(point.heading);
  return {
    x: point.x - forward.z * offset * side,
    z: point.z + forward.x * offset * side,
    heading: point.heading,
  };
}

interface RoadPostPlan {
  readonly lakeId: LakeId;
  /** How far from the town junction, in meters. */
  readonly meters: number;
  readonly side: 1 | -1;
  /** From the road's center line to the post, in meters. */
  readonly offset: number;
  /** Where the vehicle parks: meters along the road from the post, and its offset. */
  readonly parkAlong: number;
  readonly parkOffset: number;
}

/**
 * A post beside a road, its board facing the road; the player arrives in front of it looking
 * along the road toward the lake, and the vehicle parks on the same side a few meters on.
 */
function roadPost(
  id: TravelPostId,
  name: string,
  location: LocationId | undefined,
  plan: RoadPostPlan,
): TravelPost {
  const at = beside(plan.lakeId, plan.meters, plan.side, plan.offset);
  const road = pointAlong(plan.lakeId, plan.meters);
  const heading = headingOf(road.x - at.x, road.z - at.z);
  const front = forwardOf(heading);
  const park = beside(plan.lakeId, plan.meters + plan.parkAlong, plan.side, plan.parkOffset);
  return {
    id,
    name,
    location,
    pose: { x: at.x, z: at.z, heading },
    arrival: {
      x: at.x + front.x * ARRIVAL_METERS,
      z: at.z + front.z * ARRIVAL_METERS,
      heading: road.heading,
    },
    parking: park,
  };
}

/** How far before the end of its road a lake's post stands: outside the lake's area. */
export const LAKE_POST_BACK_METERS = 52;

/** Which side of its road each lake's post stands on, and how far from the center line. */
const LAKE_POST_SIDES: Readonly<Record<LakeId, { side: 1 | -1; offset: number }>> = {
  1: { side: 1, offset: 6.5 },
  2: { side: 1, offset: 5 },
  3: { side: 1, offset: 5.5 },
  4: { side: 1, offset: 6.5 },
};

function lakePost(lakeId: LakeId): TravelPost {
  const ids: Readonly<Record<LakeId, TravelPostId>> = {
    1: 'village-pond',
    2: 'forest-lake',
    3: 'city-river',
    4: 'quarry-lake',
  };
  const { side, offset } = LAKE_POST_SIDES[lakeId];
  return roadPost(ids[lakeId], lakeById(lakeId).name, lakeId, {
    lakeId,
    meters: roadLength(lakeId) - LAKE_POST_BACK_METERS,
    side,
    offset,
    // Back toward Town, so the vehicle never stands in the lake's area.
    parkAlong: -9,
    parkOffset: 5,
  });
}

/**
 * The Town post: at the corner of the square in front of where the player first stands (it looks
 * toward the merchant's shop), clear of the vehicle's spot beside the junction.
 */
const TOWN_POST_AT: Place = { x: 10.96, z: -10.96 };

function townPost(): TravelPost {
  // The board faces the middle of the square.
  const heading = headingOf(-TOWN_POST_AT.x, -TOWN_POST_AT.z);
  const front = forwardOf(heading);
  return {
    id: 'town',
    name: 'Town square',
    location: 0,
    pose: { ...TOWN_POST_AT, heading },
    arrival: {
      x: TOWN_POST_AT.x + front.x * ARRIVAL_METERS,
      z: TOWN_POST_AT.z + front.z * ARRIVAL_METERS,
      heading,
    },
    // Where the vehicle waits in Town anyway.
    parking: TOWN_PARKING,
  };
}

function buildPosts(): readonly TravelPost[] {
  return [
    townPost(),
    ...LAKE_IDS.map(lakePost),
    // The two long roads: before the forest camp on the way to Forest Lake, and before the
    // fuel stop on the way to Quarry Lake.
    roadPost('forest-camp', 'Forest camp', undefined, {
      lakeId: 2,
      meters: 760,
      side: 1,
      offset: 5.5,
      parkAlong: 8,
      parkOffset: 5,
    }),
    roadPost('fuel-stop', 'Quarry road fuel stop', undefined, {
      lakeId: 4,
      meters: 700,
      side: 1,
      offset: 6.5,
      parkAlong: 8,
      parkOffset: 5,
    }),
  ];
}

export const TRAVEL_POSTS: readonly TravelPost[] = buildPosts();

const BY_ID: ReadonlyMap<string, TravelPost> = new Map(TRAVEL_POSTS.map((post) => [post.id, post]));

export function isTravelPostId(value: unknown): value is TravelPostId {
  return typeof value === 'string' && BY_ID.has(value);
}

export function travelPostById(id: TravelPostId): TravelPost {
  const post = BY_ID.get(id);
  if (post === undefined) throw new RangeError(`No travel post ${id}.`);
  return post;
}

/** The post whose reach holds a point, if any. */
export function travelPostNear(x: number, z: number, reach: number): TravelPost | undefined {
  return TRAVEL_POSTS.find((post) => Math.hypot(post.pose.x - x, post.pose.z - z) <= reach);
}
