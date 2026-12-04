import { LAKE_IDS } from '@deeppull/game-data';

import { BridgeCreek } from './BridgeCreek.tsx';
import { Channels } from './Channels.tsx';
import { Landmarks } from './Landmarks.tsx';
import { RoadFurniture } from './RoadFurniture.tsx';
import { Roads } from './Roads.tsx';
import { Shore } from './Shore.tsx';
import { Terrain } from './Terrain.tsx';

/**
 * Slot of Task 1: the region (PRD 5.1, 13.2, 15.3 groups 1 and 2). Terrain chunks streamed
 * around the camera with a heightfield collider each and the trees, bushes, and rocks scattered
 * on them; the roads from the town junction to the four lakes; the old bridge with its weight
 * limit signs and the narrow road sign; lamp posts and fences; the shore of each lake in its
 * biome; the creek and the City River in their channels; and the Bridge Creek location where
 * the bridge spans the creek. The water of the lakes belongs to the lake scenes (Task 4).
 * Mounted inside the physics world, which the terrain colliders join.
 */
export function Region() {
  return (
    <>
      <Terrain />
      <Roads />
      <Channels />
      <BridgeCreek />
      <Landmarks />
      <RoadFurniture />
      {LAKE_IDS.map((lakeId) => (
        <Shore key={lakeId} lakeId={lakeId} />
      ))}
    </>
  );
}
