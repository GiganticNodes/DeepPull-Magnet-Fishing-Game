import { useEffect, type RefObject } from 'react';
import type { Object3D } from 'three';

/**
 * Where the engine sound of the player's vehicle sits. The driving system registers its
 * vehicle body here (one line: `useVehicleAudioAnchor(bodyRef)`); until one is registered, the
 * engine follows the trip pose on the road, or the camera.
 */

let vehicle: Object3D | undefined;

export function vehicleAudioAnchor(): Object3D | undefined {
  return vehicle;
}

export function setVehicleAudioAnchor(object: Object3D | undefined): void {
  vehicle = object;
}

/** Registers the object of a vehicle body while the component that holds it is mounted. */
export function useVehicleAudioAnchor(ref: RefObject<Object3D | null>): void {
  useEffect(() => {
    const object = ref.current ?? undefined;
    setVehicleAudioAnchor(object);
    return () => {
      if (vehicle === object) setVehicleAudioAnchor(undefined);
    };
  }, [ref]);
}
