import { useEffect, useMemo } from 'react';

import { ModelSlot } from '../../assets/ModelSlot.tsx';
import { BRIDGE_CREEK } from '../../assets/manifest.ts';
import { useLocationStore } from '../../state/location-store.ts';
import { bridgePose, roadSigns } from '../../systems/terrain/furniture.ts';
import { ROAD_LIFT } from '../../systems/terrain/road-mesh.ts';
import { BRIDGE_ROAD_METERS } from '../../systems/world-layout.ts';
import { VERTEX_COLOR_MATERIAL } from '../shared/materials.ts';
import {
  buildBridgeGeometry,
  buildNarrowSignGeometry,
  buildWeightSignGeometry,
} from './prop-geometries.ts';

/**
 * The landmarks of the roads (PRD 5.1, 15.3 groups 1 and 2): the old weight limited bridge on
 * the way to Village Pond, the weight limit signs at both ends, and the narrow road sign where
 * the forest track begins. The signs sit in their manifest slots, so the asset batches replace
 * them in place. The bridge does not: its asset (A-003) stands on plinths with its deck 1.27 m
 * up and needs the approaches of the Bridge Creek location, so until that location is in the
 * scene the 40 m placeholder bridge level with the road stays, as the road profile of
 * `systems/driving/route.ts` does. Once the location is in the scene it brings the bridge and
 * its weight limit sign itself, and this placeholder bridge and these weight limit signs give
 * way, so the road shows one set. The creek's water belongs to `Channels`.
 */
export function Landmarks() {
  const creekMounted = useLocationStore((state) => state.loaded[BRIDGE_CREEK] !== undefined);
  const bridge = useMemo(bridgePose, []);
  const signs = useMemo(
    () => roadSigns().filter((sign) => !creekMounted || sign.kind !== 'weightLimit'),
    [creekMounted],
  );
  const geometries = useMemo(
    () => ({
      bridge:
        bridge === undefined ? undefined : buildBridgeGeometry(bridge.length, BRIDGE_ROAD_METERS),
      weight: buildWeightSignGeometry(),
      narrow: buildNarrowSignGeometry(),
    }),
    [bridge],
  );
  useEffect(
    () => () => {
      geometries.bridge?.dispose();
      geometries.weight.dispose();
      geometries.narrow.dispose();
    },
    [geometries],
  );

  return (
    <>
      {creekMounted || bridge === undefined || geometries.bridge === undefined ? null : (
        <group position={[bridge.x, ROAD_LIFT, bridge.z]} rotation-y={bridge.heading}>
          <mesh
            geometry={geometries.bridge}
            material={VERTEX_COLOR_MATERIAL}
            castShadow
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
