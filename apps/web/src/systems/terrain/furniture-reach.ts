import { shadowCastDistance, type Quality, type QualityPreset } from '../quality.ts';

/**
 * Which road furniture is drawn around the camera (performance audit, ADR 0003). The fences
 * and lamp posts of the whole region used to be one batch each, drawn and cast into the shadow
 * map wherever the camera stood. Now the batches hold only the copies the camera can see, and
 * a separate pair casts the shadows of the copies inside the reach of the shadow map. Pure.
 */

/** The camera moves this far before the batches are filled again, in meters. */
export const FURNITURE_REFILL_METERS = 10;

/** Ground distances from the camera, in meters, within which furniture is filled. */
export interface FurnitureReach {
  /** Fences: their material hides them past the second level of detail distance. */
  readonly fences: number;
  /** Lamp posts and their glass: fog hides everything at the load radius. */
  readonly lamps: number;
  /** Shadows of fences and posts; 0 without shadows. */
  readonly cast: number;
}

/**
 * The reach of a preset. Each distance gains `FURNITURE_REFILL_METERS`, so a copy inside the
 * distance from wherever the camera moved since the last fill is in the batch.
 */
export function furnitureReach(preset: QualityPreset): FurnitureReach {
  const cast = shadowCastDistance(preset);
  return {
    fences: preset.lodDistances[1] + FURNITURE_REFILL_METERS,
    lamps: preset.loadRadius + FURNITURE_REFILL_METERS,
    cast: cast > 0 ? cast + FURNITURE_REFILL_METERS : 0,
  };
}

/** True when a pose at `x`, `z` is within `reach` meters of the camera on the ground. */
export function withinReach(
  x: number,
  z: number,
  cameraX: number,
  cameraZ: number,
  reach: number,
): boolean {
  const dx = x - cameraX;
  const dz = z - cameraZ;
  return dx * dx + dz * dz <= reach * reach;
}

/** Decides when the batches are filled again: first, after a move, or on a new preset. */
export class FurnitureRefill {
  private x = 0;
  private z = 0;
  private quality: Quality | undefined;

  /** True when the batches must be filled for a camera at `x`, `z`; remembers the fill. */
  due(x: number, z: number, quality: Quality): boolean {
    const moved = !withinReach(x, z, this.x, this.z, FURNITURE_REFILL_METERS);
    if (quality === this.quality && !moved) return false;
    this.x = x;
    this.z = z;
    this.quality = quality;
    return true;
  }
}
