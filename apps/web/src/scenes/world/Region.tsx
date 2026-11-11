import { LAKE_IDS } from '@deeppull/game-data';
import { CuboidCollider, RigidBody } from '@react-three/rapier';
import { useEffect, useMemo } from 'react';
import { BufferGeometry, Color, Float32BufferAttribute } from 'three';

import {
  REGION_BOUNDS,
  bridgeOf,
  forwardOf,
  pointAlong,
  roadOf,
} from '../../systems/world-layout.ts';
import {
  UNIT_PLANE,
  VERTEX_COLOR_MATERIAL,
  WORLD_COLORS,
  flatMaterial,
} from '../shared/materials.ts';

/** The road surface lies this far above the ground, so it never fights with it. */
const ROAD_LIFT = 0.03;

/** Every road as one flat ribbon of triangles: one draw call for all four. */
function buildRoadRibbons(): BufferGeometry {
  const positions: number[] = [];
  const colors: number[] = [];
  const indices: number[] = [];
  const road = new Color(WORLD_COLORS.road);
  const deck = new Color(WORLD_COLORS.bridge);
  for (const lakeId of LAKE_IDS) {
    const bridge = bridgeOf(lakeId);
    const first = positions.length / 3;
    for (const point of roadOf(lakeId)) {
      const forward = forwardOf(pointAlong(lakeId, point.meters).heading);
      const half = point.width / 2;
      const color =
        bridge !== undefined && point.meters >= bridge.start && point.meters <= bridge.end
          ? deck
          : road;
      // Left and right edge, as seen facing the lake.
      positions.push(point.x + forward.z * half, ROAD_LIFT, point.z - forward.x * half);
      positions.push(point.x - forward.z * half, ROAD_LIFT, point.z + forward.x * half);
      colors.push(color.r, color.g, color.b, color.r, color.g, color.b);
    }
    const count = (positions.length / 3 - first) / 2;
    // Counter clockwise seen from above, so the ribbon faces up.
    for (let index = 0; index < count - 1; index += 1) {
      const a = first + index * 2;
      indices.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
    }
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new Float32BufferAttribute(positions, 3));
  geometry.setAttribute('color', new Float32BufferAttribute(colors, 3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return geometry;
}

const WIDTH = REGION_BOUNDS.maxX - REGION_BOUNDS.minX;
const DEPTH = REGION_BOUNDS.maxZ - REGION_BOUNDS.minZ;
const CENTER_X = (REGION_BOUNDS.minX + REGION_BOUNDS.maxX) / 2;
const CENTER_Z = (REGION_BOUNDS.minZ + REGION_BOUNDS.maxZ) / 2;

/**
 * Slot of Task 1 (terrain, roads, and the region). This placeholder is the region flat: one
 * ground plane over `REGION_BOUNDS`, the four roads of `roadOf` as one ribbon (the bridge in
 * wood color), and one flat collider at height 0 so that vehicles and walkers have ground
 * before the terrain chunks exist. Task 1 replaces it with streamed chunks of
 * `terrainHeight` and their heightfield colliders.
 */
export function Region() {
  const roads = useMemo(buildRoadRibbons, []);
  useEffect(
    () => () => {
      roads.dispose();
    },
    [roads],
  );
  return (
    <>
      <mesh
        geometry={UNIT_PLANE}
        material={flatMaterial(WORLD_COLORS.grass)}
        position={[CENTER_X, 0, CENTER_Z]}
        scale={[WIDTH, 1, DEPTH]}
        receiveShadow
      />
      <mesh geometry={roads} material={VERTEX_COLOR_MATERIAL} receiveShadow />
      <RigidBody type="fixed" colliders={false}>
        <CuboidCollider args={[WIDTH / 2, 1, DEPTH / 2]} position={[CENTER_X, -1, CENTER_Z]} />
      </RigidBody>
    </>
  );
}
