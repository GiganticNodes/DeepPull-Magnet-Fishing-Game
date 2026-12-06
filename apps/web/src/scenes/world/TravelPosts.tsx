import { useEffect, useMemo, useRef } from 'react';

import { loadTrackerOf } from '../../assets/load-tracker.ts';
import { lakeLocation, locationPath } from '../../assets/manifest.ts';
import { ModelSlot } from '../../assets/ModelSlot.tsx';
import { useEngine, useFrame } from '../../engine/host/engine-context.ts';
import { Group } from '../../engine/scene/Group.tsx';
import { useFastTravelStore } from '../../state/fast-travel-store.ts';
import { useLocationStore } from '../../state/location-store.ts';
import { solidGroups } from '../../systems/collision/collision-groups.ts';
import { registerTravelPosts } from '../../systems/fast-travel/post-spots.ts';
import {
  POST_HALF_METERS,
  POST_HALF_WIDTH_METERS,
  POST_HEIGHT_METERS,
  TRAVEL_POSTS,
  travelPostById,
  type TravelPost,
} from '../../systems/fast-travel/travel-posts.ts';
import { groundHeight } from '../../systems/terrain/ground.ts';
import { startGate, stepGate, type GateState } from '../../systems/world-readiness.ts';
import { forwardOf } from '../../systems/world-layout.ts';
import { useFixedSolids, type PlacedSolid } from './static-solids.ts';

/** Where the board and the roof begin above the footing, meters. */
const BOARD_BOTTOM_METERS = 1.25;
/** The board's front stands this far in front of the post's center, meters. */
const BOARD_REACH_METERS = 0.12;
/** The destination shows no sooner than this after the player stood there, milliseconds. */
const MIN_SETTLE_MS = 600;

/** The footing sits on the lowest ground under it, so no edge floats on a slope. */
function footingHeight(post: TravelPost): number {
  const { x, z } = post.pose;
  const r = POST_HALF_METERS;
  return Math.min(
    groundHeight(x, z),
    groundHeight(x + r, z + r),
    groundHeight(x - r, z + r),
    groundHeight(x + r, z - r),
    groundHeight(x - r, z - r),
  );
}

/** The post and its footing, and the board under the roof, as two boxes. */
function postSolids(post: TravelPost): PlacedSolid[] {
  const { x, z, heading } = post.pose;
  const y = footingHeight(post);
  const front = forwardOf(heading);
  const boardHalf = (BOARD_REACH_METERS + 0.24) / 2;
  const boardCenter = BOARD_REACH_METERS - boardHalf;
  const roofHalfHeight = (POST_HEIGHT_METERS - BOARD_BOTTOM_METERS) / 2;
  return [
    {
      key: `travel-post:${post.id}:post`,
      solid: {
        kind: 'cuboid',
        x,
        y: y + BOARD_BOTTOM_METERS / 2,
        z,
        halfX: POST_HALF_METERS,
        halfY: BOARD_BOTTOM_METERS / 2,
        halfZ: POST_HALF_METERS,
        yaw: heading,
      },
      groups: solidGroups('thin'),
    },
    {
      key: `travel-post:${post.id}:board`,
      solid: {
        kind: 'cuboid',
        x: x + front.x * boardCenter,
        y: y + BOARD_BOTTOM_METERS + roofHalfHeight,
        z: z + front.z * boardCenter,
        halfX: POST_HALF_WIDTH_METERS,
        halfY: roofHalfHeight,
        halfZ: boardHalf,
        yaw: heading,
      },
      groups: solidGroups('thin'),
    },
  ];
}

/**
 * The world's side of fast travel while the dark screen is up (`arriving`): the destination is
 * shown only once its location (for a lake's post) is in the scene and the files it asked for
 * have settled for a few quiet frames, so the world never shows with parts missing.
 */
function useArrivalGate(): void {
  const { app } = useEngine();
  const gate = useRef<{ state: GateState; since: number } | undefined>(undefined);
  useFrame(() => {
    const travel = useFastTravelStore.getState();
    if (travel.phase !== 'arriving' || travel.settled || travel.post === undefined) {
      gate.current = undefined;
      return;
    }
    const now = performance.now();
    gate.current ??= { state: startGate(now), since: now };
    const location = travelPostById(travel.post).location;
    const slug = location === undefined || location === 0 ? undefined : lakeLocation(location);
    const locations = useLocationStore.getState();
    if (slug !== undefined && locations.requested[slug] !== true) locations.request(slug);
    const tracker = loadTrackerOf(app);
    const failed =
      slug !== undefined && tracker.counts().failed.some((url) => url.includes(locationPath(slug)));
    const next = stepGate(gate.current.state, {
      now,
      mounted: slug === undefined || locations.loaded[slug] !== undefined || failed,
      started: tracker.started,
      settled: tracker.settled,
    });
    gate.current.state = next;
    if (next.phase === 'ready' && now - gate.current.since >= MIN_SETTLE_MS) {
      useFastTravelStore.setState({ settled: true });
    }
  });
}

/**
 * The travel posts of the world (ADR 0011): the model of each post where the layout puts it, the
 * colliders of its post and its roofed board, the prompts that mark it or open the map, and the
 * arrival gate of fast travel. Mounted once inside the physics world.
 */
export function TravelPosts() {
  const solids = useMemo(() => TRAVEL_POSTS.flatMap(postSolids), []);
  useFixedSolids(solids);
  useEffect(() => registerTravelPosts(), []);
  useArrivalGate();
  return (
    <>
      {TRAVEL_POSTS.map((post) => (
        <Group
          key={post.id}
          name={`travel-post-${post.id}`}
          position={[post.pose.x, footingHeight(post), post.pose.z]}
          rotation={[0, post.pose.heading, 0]}
        >
          <ModelSlot id="travel-post" castShadows receiveShadows coarseShadows>
            {null}
          </ModelSlot>
        </Group>
      ))}
    </>
  );
}
