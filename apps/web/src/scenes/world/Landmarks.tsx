import { useEffect, useMemo } from 'react';
import { MeshStandardMaterial, PlaneGeometry } from 'three';

import { ModelSlot } from '../../assets/ModelSlot.tsx';
import { bridgePose, roadSigns } from '../../systems/terrain/furniture.ts';
import { ROAD_LIFT } from '../../systems/terrain/road-mesh.ts';
import { BRIDGE_ROAD_METERS } from '../../systems/world-layout.ts';
import { VERTEX_COLOR_MATERIAL, WORLD_COLORS } from '../shared/materials.ts';
import {
  buildBridgeGeometry,
  buildNarrowSignGeometry,
  buildWeightSignGeometry,
} from './prop-geometries.ts';

/** The creek runs across the road under the bridge; its water stands this high. */
const CREEK_WATER_LEVEL = -2.25;
/** Length of the creek water along the creek, and its width along the road. */
const CREEK_WATER_SIZE: readonly [number, number] = [300, 26];

const CREEK_MATERIAL = new MeshStandardMaterial({
  color: WORLD_COLORS.water,
  roughness: 0.15,
  metalness: 0.05,
});

/**
 * The landmarks of the roads (PRD 5.1, 15.3 groups 1 and 2): the old weight limited bridge
 * over the creek on the way to Village Pond, the water of the creek under it, the weight limit
 * signs at both ends, and the narrow road sign where the forest track begins. Each model sits
 * in its manifest slot, so the asset batches replace the placeholders in place.
 */
export function Landmarks() {
  const bridge = useMemo(bridgePose, []);
  const signs = useMemo(roadSigns, []);
  const geometries = useMemo(
    () => ({
      bridge:
        bridge === undefined ? undefined : buildBridgeGeometry(bridge.length, BRIDGE_ROAD_METERS),
      weight: buildWeightSignGeometry(),
      narrow: buildNarrowSignGeometry(),
      creek: new PlaneGeometry(CREEK_WATER_SIZE[0], CREEK_WATER_SIZE[1]).rotateX(-Math.PI / 2),
    }),
    [bridge],
  );
  useEffect(
    () => () => {
      geometries.bridge?.dispose();
      geometries.weight.dispose();
      geometries.narrow.dispose();
      geometries.creek.dispose();
    },
    [geometries],
  );

  return (
    <>
      {bridge === undefined || geometries.bridge === undefined ? null : (
        <group position={[bridge.x, ROAD_LIFT, bridge.z]} rotation-y={bridge.heading}>
          <ModelSlot id="bridge-pond">
            <mesh
              geometry={geometries.bridge}
              material={VERTEX_COLOR_MATERIAL}
              castShadow
              receiveShadow
            />
          </ModelSlot>
          <mesh
            geometry={geometries.creek}
            material={CREEK_MATERIAL}
            position={[0, CREEK_WATER_LEVEL - ROAD_LIFT, 0]}
            receiveShadow
          />
        </group>
      )}
      {signs.map((sign) => (
        <group
          key={`${sign.kind}:${sign.pose.x.toFixed(1)}`}
          position={[sign.pose.x, sign.pose.y, sign.pose.z]}
          rotation-y={sign.pose.heading}
        >
          <ModelSlot id={sign.kind === 'weightLimit' ? 'sign-weight-limit' : 'sign-narrow-road'}>
            <mesh
              geometry={sign.kind === 'weightLimit' ? geometries.weight : geometries.narrow}
              material={VERTEX_COLOR_MATERIAL}
              castShadow
            />
          </ModelSlot>
        </group>
      ))}
    </>
  );
}
