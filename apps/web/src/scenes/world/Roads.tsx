import { useEffect, useMemo } from 'react';
import { BufferGeometry, Float32BufferAttribute, MeshStandardMaterial } from 'three';

import { buildRoadMesh } from '../../systems/terrain/road-mesh.ts';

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

function buildGeometry(): BufferGeometry {
  const mesh = buildRoadMesh();
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new Float32BufferAttribute(mesh.positions, 3));
  geometry.setAttribute('normal', new Float32BufferAttribute(mesh.normals, 3));
  geometry.setAttribute('color', new Float32BufferAttribute(mesh.colors, 3));
  geometry.computeBoundingSphere();
  return geometry;
}

/**
 * Every road of the region as one mesh and one draw call: the wide asphalt roads with their
 * lines, the narrow forest track to Forest Lake, and the planks of the old bridge.
 */
export function Roads() {
  const geometry = useMemo(buildGeometry, []);
  useEffect(
    () => () => {
      geometry.dispose();
    },
    [geometry],
  );
  return <mesh geometry={geometry} material={ROAD_MATERIAL} receiveShadow />;
}
