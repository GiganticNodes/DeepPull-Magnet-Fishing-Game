import { LAKE_IDS } from '@deeppull/game-data';
import { useLayoutEffect, useMemo } from 'react';

import { BRIDGE_CREEK } from '../../assets/manifest.ts';
import { useEngine } from '../../engine/host/engine-context.ts';
import { TrimeshCollider } from '../../engine/physics/colliders.tsx';
import { MeshEntity } from '../../engine/scene/Group.tsx';
import type { MeshArrays } from '../../engine/scene/mesh-data.ts';
import { useLocationStore } from '../../state/location-store.ts';
import {
  apronCut,
  buildApronCollider,
  buildApronMesh,
  mergeRoadMeshes,
} from '../../systems/terrain/road-apron.ts';
import { buildCornerMesh, worldRoadPaint } from '../../systems/terrain/road-markings.ts';
import {
  ROAD_SURFACE_STRIDE,
  buildRoadMesh,
  type RoadGap,
  type RoadMesh,
} from '../../systems/terrain/road-mesh.ts';
import { buildRoadCollider } from '../../systems/terrain/road-surface.ts';
import { bridgeOf } from '../../systems/world-layout.ts';
import {
  ROAD_MATERIAL,
  ROAD_SURFACE_SEMANTIC,
  attachRoadTextures,
  exposeRoadDebug,
} from './road-material.ts';

/**
 * The drawn arrays of the road mesh: its colors, and its surface stream for the textured road
 * material (`road-material.ts`), which also darkens and shines in the rain.
 */
export function roadMeshArrays(road: RoadMesh): MeshArrays {
  return {
    positions: road.positions,
    normals: road.normals,
    colors: road.colors,
    streams: [
      { semantic: ROAD_SURFACE_SEMANTIC, data: road.surface, components: ROAD_SURFACE_STRIDE },
    ],
  };
}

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
  const { app } = useEngine();
  useLayoutEffect(() => {
    attachRoadTextures(app);
    exposeRoadDebug(app);
  }, [app]);
  // The ribbon leaves the span to the location while it is mounted, and the stretch of every
  // apron (`road-apron.ts`) to the apron, which tapers into the location's own surface.
  const cut = useMemo(() => {
    const span = bridgeOf(1);
    const gaps: RoadGap[] =
      creekMounted && span !== undefined ? [{ lakeId: 1, start: span.start, end: span.end }] : [];
    return apronCut(gaps);
  }, [creekMounted]);
  // The asphalt is painted by the world's plan (`road-markings.ts`): edge lines that turn at
  // the junction corners and break at the ways in, center lines from the stop bars.
  const road = useMemo(
    () =>
      roadMeshArrays(
        mergeRoadMeshes(
          mergeRoadMeshes(
            buildRoadMesh(LAKE_IDS, cut.gaps, worldRoadPaint),
            buildApronMesh(cut.aprons),
          ),
          buildCornerMesh(),
        ),
      ),
    [cut],
  );
  const collider = useMemo(() => {
    const surface = buildRoadCollider(LAKE_IDS, cut.gaps);
    const apron = buildApronCollider(cut.aprons);
    const base = surface.vertices.length / 3;
    const vertices = new Float32Array(surface.vertices.length + apron.vertices.length);
    vertices.set(surface.vertices, 0);
    vertices.set(apron.vertices, surface.vertices.length);
    const indices = new Uint32Array(surface.indices.length + apron.indices.length);
    indices.set(surface.indices, 0);
    for (let i = 0; i < apron.indices.length; i += 1)
      indices[surface.indices.length + i] = (apron.indices[i] ?? 0) + base;
    return [vertices, indices] as const;
  }, [cut]);
  return (
    <>
      <MeshEntity name="roads" mesh={road} material={ROAD_MATERIAL} receiveShadows />
      <TrimeshCollider args={collider} />
    </>
  );
}
