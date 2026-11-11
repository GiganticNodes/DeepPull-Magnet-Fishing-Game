import { LAKE_IDS } from '@deeppull/game-data';

import { Landmarks } from './Landmarks.tsx';
import { RoadFurniture } from './RoadFurniture.tsx';
import { Roads } from './Roads.tsx';
import { Shore } from './Shore.tsx';
import { Terrain } from './Terrain.tsx';

/**
 * Slot of Task 1: the region (PRD 5.1, 13.2, 15.3 groups 1 and 2). Terrain chunks streamed
 * around the camera with a heightfield collider each and the trees, bushes, and rocks scattered
 * on them; the roads from the town junction to the four lakes; the old bridge with its weight
 * limit signs and the narrow road sign; lamp posts and fences; and the shore of each lake in
 * its biome. The water of the lakes belongs to the lake scenes (Task 4). Mounted inside the
 * physics world, which the terrain colliders join.
 */
export function Region() {
  return (
    <>
      <Terrain />
      <Roads />
      <Landmarks />
      <RoadFurniture />
      {LAKE_IDS.map((lakeId) => (
        <Shore key={lakeId} lakeId={lakeId} />
      ))}
    </>
  );
}
