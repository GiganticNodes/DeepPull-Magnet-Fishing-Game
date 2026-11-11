import { useFrame } from '@react-three/fiber';
import { useRef } from 'react';
import type { Mesh } from 'three';

import { WORLD_COLORS, UNIT_BOX, flatMaterial } from '../../scenes/shared/materials.ts';
import { useWorldStore, worldChainTime } from '../../state/world-store.ts';
import { lakeSite, type Pose } from '../../systems/world-layout.ts';
import { tripPose } from '../../systems/world-sync.ts';

/** Where the placeholder vehicle waits in Town: beside the junction, facing north. */
const TOWN_PARKING: Pose = { x: 9, z: 9, heading: Math.PI };

/**
 * Slot of Task 2 (vehicles and driving). This placeholder is a box in the color of the
 * vehicle class: parked at the landing of the lake or beside the junction, and, during a
 * trip, on the road at the share of the trip the chain time says (`tripPose`). It has no body
 * yet. Task 2 replaces it with the four vehicles on Rapier's ray cast vehicle controller, the
 * chase camera, "Drive for me", and the arrival gate (`setArrivalGate('vehicle')`, then
 * `reachDestination()`).
 */
export function VehicleRig() {
  const body = useRef<Mesh>(null);
  const vehicleClass = useWorldStore((state) => state.vehicleClass);

  useFrame(() => {
    const mesh = body.current;
    if (mesh === null) return;
    const { area, trip } = useWorldStore.getState();
    const pose =
      area === 'road'
        ? trip === undefined
          ? undefined
          : tripPose(trip, worldChainTime())
        : area === 0
          ? TOWN_PARKING
          : lakeSite(area).landing;
    if (pose === undefined) return;
    mesh.position.set(pose.x, 0, pose.z);
    mesh.rotation.y = pose.heading;
  });

  return (
    <mesh
      ref={body}
      geometry={UNIT_BOX}
      material={flatMaterial(WORLD_COLORS.vehicles[vehicleClass - 1] ?? WORLD_COLORS.vehicles[0])}
      scale={[1.9, 1.5, 4.2]}
      castShadow
    />
  );
}
