import type { LocationSlug } from '../../assets/manifest.ts';
import type { MountedLocation } from '../../state/location-store.ts';
import { insideOutline, locationDisc, worldToFrame } from '../locations/location-data.ts';
import { channelGround } from '../locations/water-surface.ts';
import { LOCATION_SEAM_METERS } from '../player/walk-bounds.ts';
import type { Place } from '../world-layout.ts';

/**
 * Whose ground holds the vehicle: the region's terrain, or a mounted location's own (its ground,
 * banks, and bed under the water) or a channel's bed and banks, the rule of the walk
 * (`systems/player/walk-location.ts`) for a body as long as a vehicle.
 *
 * Inside the disc of a location that draws its own ground, the region's heightfield is a stand
 * in: flat at the banks' height, so a vehicle driven over City River's water or Bridge Creek's
 * creek stood on it, held up on the water at the bank's height. Where the location's ground (or a
 * channel's) is under every wheel, the vehicle's wheel rays and hull leave the heightfield out
 * (`DrivenVehicle`): on land the two grounds lie at the same height, so nothing changes there,
 * and over water the vehicle meets the bed, wades, and stalls (`water-drag.ts`). Near the rim the
 * rule waits until the whole vehicle is inside, `reach` meters from its center (half its length
 * plus the seam the walk keeps), so no wheel at the rim loses its ground. Pure; presentation only.
 */

type Loaded = Partial<Readonly<Record<LocationSlug, MountedLocation>>>;

/** The mounted location whose own ground holds a vehicle reaching `reach` meters around `point`. */
export function vehicleLocationAt(
  loaded: Loaded,
  point: Place,
  reach: number,
): MountedLocation | undefined {
  for (const location of Object.values(loaded)) {
    const disc = locationDisc(location.frame);
    const distance = Math.hypot(point.x - disc.x, point.z - disc.z);
    if (distance >= disc.radius) continue;
    if (distance < disc.radius - LOCATION_SEAM_METERS - Math.max(0, reach)) return location;
    // At the rim only over the location's water, where a channel takes over past it.
    const { across, toward } = worldToFrame(location.frame, point.x, point.z);
    if (insideOutline(location.data.water.outline, across, toward)) return location;
  }
  return undefined;
}

/** True where the vehicle leaves the region's heightfield out (see the module comment). */
export function vehicleLeavesTerrain(loaded: Loaded, point: Place, reach: number): boolean {
  return (
    vehicleLocationAt(loaded, point, reach) !== undefined ||
    channelGround(loaded, point.x, point.z) !== undefined
  );
}
