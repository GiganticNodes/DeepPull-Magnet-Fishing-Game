import { LAKE_IDS } from '@deeppull/game-data';
import { StandardMaterial } from 'playcanvas';
import { useMemo } from 'react';

import { BRIDGE_CREEK } from '../../assets/manifest.ts';
import { TrimeshCollider } from '../../engine/physics/colliders.tsx';
import { MeshEntity } from '../../engine/scene/Group.tsx';
import { SharedMaterial } from '../../engine/scene/shared-material.ts';
import { useLocationStore } from '../../state/location-store.ts';
import { buildRoadMesh } from '../../systems/terrain/road-mesh.ts';
import { buildRoadCollider } from '../../systems/terrain/road-surface.ts';
import { bridgeOf } from '../../systems/world-layout.ts';
import { registerWetSurface } from '../sky/wet-surfaces.ts';

/**
 * The road surfaces sit a few centimeters above the flat ground under them; a depth bias (three's
 * polygon offset) keeps them in front of it at any distance, so they never flicker into the
 * terrain.
 */
const ROAD_MATERIAL = new SharedMaterial('road', () => {
  const material = new StandardMaterial();
  material.name = 'road';
  material.diffuseVertexColor = true;
  material.flatShading = true;
  material.useMetalness = true;
  material.metalness = 0;
  // three's roughness 0.92.
  material.gloss = 0.08;
  material.depthBias = -2;
  material.slopeDepthBias = -2;
  material.update();
  // Wet asphalt darkens and shines in the rain (`scenes/sky/wet-surfaces.ts`).
  registerWetSurface(material, 'road');
  return material;
});

/**
 * Every road of the region as one mesh and one draw call: the wide asphalt roads with their
 * lines, the narrow forest track to Forest Lake, and the planks of the old bridge. While the
 * Bridge Creek location is in the scene, the ribbon stops where its approaches begin (the ends
 * of the bridge span) and leaves the span to the location's ramps and bridge. The same ribbon is a
 * fixed triangle mesh collider, so the wheels of a vehicle roll on the drawn asphalt, a few
 * centimeters above the ground's heightfield, instead of sinking into it.
 */
export function Roads() {
  const creekMounted = useLocationStore((state) => state.loaded[BRIDGE_CREEK] !== undefined);
  const road = useMemo(() => {
    const span = bridgeOf(1);
    return buildRoadMesh(
      LAKE_IDS,
      creekMounted && span !== undefined ? [{ lakeId: 1, start: span.start, end: span.end }] : [],
    );
  }, [creekMounted]);
  const collider = useMemo(() => {
    const span = bridgeOf(1);
    const surface = buildRoadCollider(
      LAKE_IDS,
      creekMounted && span !== undefined ? [{ lakeId: 1, start: span.start, end: span.end }] : [],
    );
    return [surface.vertices, surface.indices] as const;
  }, [creekMounted]);
  return (
    <>
      <MeshEntity name="roads" mesh={road} material={ROAD_MATERIAL} receiveShadows />
      <TrimeshCollider args={collider} />
    </>
  );
}
