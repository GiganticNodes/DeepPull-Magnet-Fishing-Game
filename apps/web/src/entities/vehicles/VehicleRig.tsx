import { useCallback, useEffect, useRef, useState } from 'react';
import type { Group } from 'three';

import { useWorldStore } from '../../state/world-store.ts';
import { useDriveStore } from '../../systems/driving/drive-store.ts';
import { vehicleTelemetry } from '../../systems/driving/telemetry.ts';
import { cameraFollows, drivePhase } from '../../systems/driving/trip-machine.ts';
import { VEHICLE_SPECS } from '../../systems/driving/vehicle-specs.ts';
import { createVehicleMachine } from '../../systems/driving/vehicle-step.ts';
import { useAction } from '../../systems/input/input.ts';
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
 * decides again. Out of a trip, a player at the wheel gets out with E once stopped; getting in
 * is up to the on foot player (`setMode('driving')` beside `vehicleTelemetry`).
 */
export function VehicleRig() {
  const area = useWorldStore((state) => state.area);
  const trip = useWorldStore((state) => state.trip);
  const mode = useWorldStore((state) => state.mode);
  const chainClass = useWorldStore((state) => state.vehicleClass);
  const quality = useWorldStore((state) => state.quality);
  const departure = useDriveStore((state) => state.departure);
  const [machine] = useState(() => createVehicleMachine(useDriveStore.getState().rescues));
  const anchor = useRef<Group>(null);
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
    world.setMode('onFoot');
  }, []);
  useAction('interact', leave);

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
