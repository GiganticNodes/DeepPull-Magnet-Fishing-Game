import { LAKE_IDS } from '@deeppull/game-data';
import { useEffect, useMemo } from 'react';
import { BufferGeometry, Float32BufferAttribute, MeshStandardMaterial } from 'three';

import { BRIDGE_CREEK } from '../../assets/manifest.ts';
import { useLocationStore } from '../../state/location-store.ts';
import { buildRoadMesh, type RoadGap } from '../../systems/terrain/road-mesh.ts';
import { bridgeOf } from '../../systems/world-layout.ts';

/**
 * The road surfaces sit a few centimeters above the flat ground under them; a polygon offset
 * keeps them in front of it at any distance, so they never flicker into the terrain.
 */
const ROAD_MATERIAL = new MeshStandardMaterial({
  vertexColors: true,
  flatShading: true,
  roughness: 0.92,
  metalness: 0,
  polygonOffset: true,
  polygonOffsetFactor: -2,
  polygonOffsetUnits: -2,
});

function buildGeometry(gaps: readonly RoadGap[]): BufferGeometry {
  const mesh = buildRoadMesh(LAKE_IDS, gaps);
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new Float32BufferAttribute(mesh.positions, 3));
  geometry.setAttribute('normal', new Float32BufferAttribute(mesh.normals, 3));
  geometry.setAttribute('color', new Float32BufferAttribute(mesh.colors, 3));
  geometry.computeBoundingSphere();
  return geometry;
}

/**
 * Every road of the region as one mesh and one draw call: the wide asphalt roads with their
 * lines, the narrow forest track to Forest Lake, and the planks of the old bridge. While the
 * Bridge Creek location is in the scene, the ribbon stops where its approaches begin (the ends
 * of the bridge span) and leaves the span to the location's ramps and bridge.
 */
export function Roads() {
  const creekMounted = useLocationStore((state) => state.loaded[BRIDGE_CREEK] !== undefined);
  const geometry = useMemo(() => {
    const span = bridgeOf(1);
    return buildGeometry(
      creekMounted && span !== undefined ? [{ lakeId: 1, start: span.start, end: span.end }] : [],
    );
  }, [creekMounted]);
  useEffect(
    () => () => {
      geometry.dispose();
    },
    [geometry],
  );
  return <mesh geometry={geometry} material={ROAD_MATERIAL} receiveShadow />;
}
