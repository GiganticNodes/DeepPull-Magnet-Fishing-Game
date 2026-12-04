import type { WaterDrive } from '../driving/water-drag.ts';
import { FOLIAGE_LOOKS } from './foliage-kinds.ts';
import { createContact, foliageField, type FoliageContact } from './foliage-field.ts';

/**
 * What soft plants do to whoever pushes through them (presentation only, the player's own
 * movement): the walk slows by the plant's hold, as far as the body is inside its leaves, and a
 * vehicle loses a little of its engine and is held back a little. Nothing here blocks: the
 * plants have no colliders. The rules are pure; the two helpers at the end ask the world's
 * foliage field, for the walk (`PlayerRig.tsx`) and the vehicle step (`vehicle-step.ts`).
 */

/** Bodies that push through plants, by their radius on the ground in meters. */
export const WALKER_RADIUS_METERS = 0.3;

/** The share of the walking speed left in the plant of `contact`, 1 outside any plant. */
export function walkFactor(contact: FoliageContact): number {
  if (contact.kind === undefined || contact.share <= 0) return 1;
  return 1 - FOLIAGE_LOOKS[contact.kind].walkHold * Math.min(1, contact.share);
}

/**
 * The drive of a vehicle in the plant of `contact`, on top of what the water does (`drive`):
 * the engine's share cut and the hold added. A drowned engine stays drowned.
 */
export function foliageDrive(drive: WaterDrive, contact: FoliageContact): WaterDrive {
  if (contact.kind === undefined || contact.share <= 0 || drive.stalled) return drive;
  const look = FOLIAGE_LOOKS[contact.kind];
  const share = Math.min(1, contact.share);
  return {
    engineShare: drive.engineShare * (1 - look.engineHold * share),
    drag: drive.drag + look.drag * share,
    stalled: false,
  };
}

// Scratch contacts of the walk and the vehicle step: each runs once per physics step.
const WALK_CONTACT = createContact();
const VEHICLE_CONTACT = createContact();

/** The share of the walking speed left for a walker whose feet are at (`x`, `y`, `z`). */
export function foliageWalkFactor(x: number, y: number, z: number): number {
  return walkFactor(foliageField.contact(x, y, z, WALKER_RADIUS_METERS, WALK_CONTACT));
}

/** The radius on the ground a vehicle pushes plants with, from its size. */
export function vehicleReach(width: number, length: number): number {
  return Math.max(width, length) * 0.35;
}

/**
 * The drive of a vehicle of `width` and `length` whose base is at (`x`, `y`, `z`), in the plants
 * there, on top of what the water does.
 */
export function foliageVehicleDrive(
  drive: WaterDrive,
  x: number,
  y: number,
  z: number,
  width: number,
  length: number,
): WaterDrive {
  const contact = foliageField.contact(x, y, z, vehicleReach(width, length), VEHICLE_CONTACT);
  return foliageDrive(drive, contact);
}
