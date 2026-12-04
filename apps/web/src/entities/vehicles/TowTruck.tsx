import type { ToolClass } from '@deeppull/game-data';
import { Quat, type Entity } from 'playcanvas';
import { useRef } from 'react';

import { useFrame } from '../../engine/host/engine-context.ts';
import { quatFromEuler } from '../../engine/math/euler.ts';
import { Group } from '../../engine/scene/Group.tsx';
import { useWorldStore, worldChainTime } from '../../state/world-store.ts';
import { useDriveStore } from '../../systems/driving/drive-store.ts';
import { drivePhase, towTruckPlacement } from '../../systems/driving/trip-machine.ts';
import { TOW_TRUCK, VEHICLE_SPECS } from '../../systems/driving/vehicle-specs.ts';
import type { VehicleParts } from './vehicle-parts.ts';
import { VehicleModel } from './VehicleModel.tsx';

// Scratch rotation of the frame loop: one tow truck exists, and nothing here allocates.
const ROTATION = new Quat();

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
  const group = useRef<Entity | null>(null);
  const parts = useRef<VehicleParts | null>(null);
  const spin = useRef(0);
  const last = useRef({ x: 0, z: 0 });

  useFrame(() => {
    const truck = group.current;
    if (truck === null) return;
    const { area, trip } = useWorldStore.getState();
    const { departure } = useDriveStore.getState();
    if (trip?.tow !== true && departure?.tow !== true) {
      truck.enabled = false;
      return;
    }
    const phase = drivePhase(area, trip, departure);
    const placement = towTruckPlacement(
      phase,
      worldChainTime(),
      VEHICLE_SPECS[towedClass],
      TOW_TRUCK,
    );
    truck.enabled = placement !== undefined;
    if (placement === undefined) return;
    truck.setLocalPosition(placement.x, placement.y, placement.z);
    truck.setLocalRotation(quatFromEuler(ROTATION, -placement.pitch, placement.heading, 0, 'YXZ'));
    const moved = Math.hypot(placement.x - last.current.x, placement.z - last.current.z);
    last.current.x = placement.x;
    last.current.z = placement.z;
    const drawn = parts.current;
    // A jump (the first frame, a new tow) is not a roll of the wheels.
    if (!animateWheels || drawn === null || moved > TOW_TRUCK.length) return;
    spin.current += moved / TOW_TRUCK.wheelRadius;
    drawn.wheels.pose(TOW_TRUCK, 0, undefined, spin.current);
  });

  return (
    <Group ref={group} name="tow-truck" visible={false}>
      <VehicleModel kind="tow" parts={parts} />
    </Group>
  );
}
