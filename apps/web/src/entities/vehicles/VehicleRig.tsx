import type { Entity } from 'playcanvas';
import { useCallback, useEffect, useRef, useState } from 'react';

import { useFrame } from '../../engine/host/engine-context.ts';
import { useWorldStore } from '../../state/world-store.ts';
import { requestSpawn } from '../player/player-state.ts';
import { useDriveStore } from '../../systems/driving/drive-store.ts';
import { vehicleTelemetry } from '../../systems/driving/telemetry.ts';
import { cameraFollows, drivePhase } from '../../systems/driving/trip-machine.ts';
import { VEHICLE_SPECS } from '../../systems/driving/vehicle-specs.ts';
import { GET_IN_LABEL, driverDoorPose, getInReach } from '../../systems/driving/vehicle-door.ts';
import { createVehicleMachine } from '../../systems/driving/vehicle-step.ts';
import { useAction } from '../../systems/input/input.ts';
import { registerInteractable } from '../../systems/interaction/registry.ts';
import { ChaseCamera } from './ChaseCamera.tsx';
import { DrivenVehicle } from './DrivenVehicle.tsx';
import { TowTruck } from './TowTruck.tsx';

/** A press of E this soon after getting in is the same press: it does not get out again. */
const LEAVE_GUARD_MS = 400;
/** The player gets out only of a vehicle that has (nearly) stopped, m/s. */
const LEAVE_SPEED = 1;

/**
 * Slot of Task 2 (vehicles and driving): the vehicle of the class the chain says, its chase
 * camera, and the tow truck (open world plan rulings 2 and 3, ADR 0006).
 *
 * While mounted it holds the arrival of a trip until the vehicle reaches the destination area
 * (`setArrivalGate('vehicle')`); unmounted (no WebGL, the world failed), the chain alone
 * decides again. Out of a trip, the player on foot gets in by walking up to the parked vehicle
 * and using it (E), and gets out with E once stopped, beside the driver's door.
 */
export function VehicleRig() {
  const area = useWorldStore((state) => state.area);
  const trip = useWorldStore((state) => state.trip);
  const mode = useWorldStore((state) => state.mode);
  const chainClass = useWorldStore((state) => state.vehicleClass);
  const quality = useWorldStore((state) => state.quality);
  const departure = useDriveStore((state) => state.departure);
  const [machine] = useState(() => createVehicleMachine(useDriveStore.getState().rescues));
  const anchor = useRef<Entity | null>(null);
  const drivingSince = useRef(0);

  const phase = drivePhase(area, trip, departure);
  // While a departure waits, the vehicle that sets off shows: in Town it may be another one.
  const vehicleClass = phase.kind === 'waiting' ? phase.departure.vehicleClass : chainClass;
  const animateWheels = quality !== 'low';

  useEffect(() => {
    useWorldStore.getState().setArrivalGate('vehicle');
    const unsubscribe = useWorldStore.subscribe((state, previous) => {
      if (state.mode === 'driving' && previous.mode !== 'driving') {
        drivingSince.current = performance.now();
      }
    });
    return () => {
      unsubscribe();
      useWorldStore.getState().setArrivalGate('chain');
      vehicleTelemetry.present = false;
    };
  }, []);

  const leave = useCallback(() => {
    const world = useWorldStore.getState();
    if (world.mode !== 'driving' || world.trip !== undefined) return;
    if (performance.now() - drivingSince.current < LEAVE_GUARD_MS) return;
    if (Math.abs(vehicleTelemetry.speed) > LEAVE_SPEED) return;
    requestSpawn(driverDoorPose(vehicleTelemetry, VEHICLE_SPECS[vehicleClass].width));
    world.setMode('onFoot');
  }, [vehicleClass]);
  useAction('interact', leave);

  // Getting in: a prompt beside the parked vehicle while the player is on foot. Its position
  // follows the vehicle each frame; without a vehicle in the world it is out of every reach.
  const door = useRef({ x: Infinity, z: Infinity });
  const parked = phase.kind === 'parked';
  const length = VEHICLE_SPECS[vehicleClass].length;
  useEffect(() => {
    if (!parked || mode !== 'onFoot') return;
    return registerInteractable({
      id: 'vehicle',
      position: door.current,
      radius: getInReach(length),
      label: GET_IN_LABEL,
      onInteract: () => {
        const world = useWorldStore.getState();
        if (!vehicleTelemetry.present || world.mode !== 'onFoot' || world.trip !== undefined)
          return;
        world.setMode('driving');
      },
    });
  }, [parked, mode, length]);
  useFrame(() => {
    door.current.x = vehicleTelemetry.present ? vehicleTelemetry.x : Infinity;
    door.current.z = vehicleTelemetry.present ? vehicleTelemetry.z : Infinity;
  });

  return (
    <>
      <DrivenVehicle
        key={vehicleClass}
        vehicleClass={vehicleClass}
        machine={machine}
        anchor={anchor}
        animateWheels={animateWheels}
      />
      <TowTruck towedClass={vehicleClass} animateWheels={animateWheels} />
      {cameraFollows(phase, mode) ? (
        <ChaseCamera anchor={anchor} spec={VEHICLE_SPECS[vehicleClass]} />
      ) : null}
    </>
  );
}
