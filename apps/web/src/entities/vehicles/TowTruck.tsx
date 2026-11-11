import type { ToolClass } from '@deeppull/game-data';
import { useFrame } from '@react-three/fiber';
import { useRef } from 'react';
import type { Group, InstancedMesh } from 'three';

import { useWorldStore, worldChainTime } from '../../state/world-store.ts';
import { useDriveStore } from '../../systems/driving/drive-store.ts';
import { drivePhase, towTruckPlacement } from '../../systems/driving/trip-machine.ts';
import { TOW_TRUCK, VEHICLE_SPECS } from '../../systems/driving/vehicle-specs.ts';
import { VehicleModel, poseWheels } from './VehicleModel.tsx';

export interface TowTruckProps {
  /** The vehicle it tows: its length sets the gap between the two. */
  readonly towedClass: ToolClass;
  /** False on the low preset: the wheels stay still. */
  readonly animateWheels: boolean;
}

/**
 * The tow truck of `towToTown` (PRD 8.3): it waits in front of the vehicle while the tow is
 * on its way, then pulls it home at the pace of the chain. Hidden, not unmounted, the rest of
 * the time (ADR 0003). It has no body: nothing drives into it on a road nobody else uses.
 */
export function TowTruck({ towedClass, animateWheels }: TowTruckProps) {
  const group = useRef<Group>(null);
  const wheels = useRef<InstancedMesh>(null);
  const spin = useRef(0);
  const last = useRef({ x: 0, z: 0 });

  useFrame(() => {
    const truck = group.current;
    if (truck === null) return;
    const { area, trip } = useWorldStore.getState();
    const { departure } = useDriveStore.getState();
    if (trip?.tow !== true && departure?.tow !== true) {
      truck.visible = false;
      return;
    }
    const phase = drivePhase(area, trip, departure);
    const placement = towTruckPlacement(
      phase,
      worldChainTime(),
      VEHICLE_SPECS[towedClass],
      TOW_TRUCK,
    );
    truck.visible = placement !== undefined;
    if (placement === undefined) return;
    truck.position.set(placement.x, placement.y, placement.z);
    truck.rotation.set(-placement.pitch, placement.heading, 0, 'YXZ');
    const moved = Math.hypot(placement.x - last.current.x, placement.z - last.current.z);
    last.current.x = placement.x;
    last.current.z = placement.z;
    const mesh = wheels.current;
    // A jump (the first frame, a new tow) is not a roll of the wheels.
    if (!animateWheels || mesh === null || moved > TOW_TRUCK.length) return;
    spin.current += moved / TOW_TRUCK.wheelRadius;
    poseWheels(mesh, TOW_TRUCK, 0, undefined, spin.current);
  });

  return (
    <group ref={group} visible={false}>
      <VehicleModel kind="tow" wheels={wheels} />
    </group>
  );
}
