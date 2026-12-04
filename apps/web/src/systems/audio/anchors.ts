import type { Entity } from 'playcanvas';
import { useEffect, type RefObject } from 'react';

/**
 * Where the engine sound of the player's vehicle sits. The driving system registers the entity
 * that draws its vehicle body here (one line: `useVehicleAudioAnchor(entityRef)`); until one is
 * registered, the engine follows the trip pose on the road, or the camera.
 */

let vehicle: Entity | undefined;

export function vehicleAudioAnchor(): Entity | undefined {
  return vehicle;
}

export function setVehicleAudioAnchor(entity: Entity | undefined): void {
  vehicle = entity;
}

/** Registers the entity of a vehicle body while the component that holds it is mounted. */
export function useVehicleAudioAnchor(ref: RefObject<Entity | null>): void {
  useEffect(() => {
    const entity = ref.current ?? undefined;
    setVehicleAudioAnchor(entity);
    return () => {
      if (vehicle === entity) setVehicleAudioAnchor(undefined);
    };
  }, [ref]);
}
