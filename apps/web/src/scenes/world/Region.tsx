import { LAKE_IDS } from '@deeppull/game-data';

import { BridgeCreek } from './BridgeCreek.tsx';
import { BuildingImpostors } from './BuildingImpostors.tsx';
import { ChannelColliders } from './ChannelColliders.tsx';
import { Channels } from './Channels.tsx';
import { Landmarks } from './Landmarks.tsx';
import { PlaceholderSolids } from './PlaceholderSolids.tsx';
import { RoadFurniture } from './RoadFurniture.tsx';
import { RoadSolids } from './RoadSolids.tsx';
import { RoadsideLots } from './RoadsideLots.tsx';
import { RoadsideSolids } from './RoadsideSolids.tsx';
import { Roads } from './Roads.tsx';
import { Shore } from './Shore.tsx';
import { Terrain } from './Terrain.tsx';
import { WorldDressing } from './WorldDressing.tsx';

/**
 * Slot of Task 1: the region (PRD 5.1, 13.2, 15.3 groups 1 and 2). Terrain chunks streamed
 * around the camera with a heightfield collider each and the trees, bushes, and rocks scattered
 * on them; the roads from the town junction to the four lakes; the old bridge with its weight
 * limit signs and the narrow road sign; lamp posts and fences; the shore of each lake in its
 * biome; the creek and the City River in their channels; the Bridge Creek location where the
 * bridge spans the creek; and the settlements along the roads with their houses, parked cars,
 * and gardens (`RoadsideLots`, colliding through `RoadsideSolids`); the dressing of Town, the
 * yards, the roadsides, and the lake shores (`WorldDressing`). The water of the lakes
 * belongs to the lake scenes (Task 4). The
 * trees, rocks, lamps, fences, and signs near the player and the vehicle collide
 * (`ScatterSolids` in the terrain, `RoadSolids`), as do the placeholder bridge and shores until
 * their locations replace them (`PlaceholderSolids`).
 * Mounted inside the physics world, which the terrain colliders join.
 */
export function Region() {
  return (
    <>
      <Terrain />
      <Roads />
      <Channels />
      <ChannelColliders />
      <BridgeCreek />
      <Landmarks />
      <RoadFurniture />
      <RoadSolids />
      <RoadsideLots />
      <BuildingImpostors />
      <RoadsideSolids />
      <WorldDressing />
      <PlaceholderSolids />
      {LAKE_IDS.map((lakeId) => (
        <Shore key={lakeId} lakeId={lakeId} />
      ))}
    </>
  );
}
