import type { LocationId } from '@deeppull/game-data';

import { lakeLocation, type LocationSlug } from '../../assets/manifest.ts';
import type { MountedLocation } from '../../state/location-store.ts';
import { insideOutline, locationDisc, worldToFrame } from '../locations/location-data.ts';
import { channelGround } from '../locations/water-surface.ts';
import type { Place } from '../world-layout.ts';
import { LOCATION_SEAM_METERS, onLocationGround } from './walk-bounds.ts';

/**
 * Whose ground the walk stands on at a point: a mounted location's own (its ground collider, its
 * banks and its bed under the water), a channel's bed and banks, or the region's terrain.
 *
 * Every location that draws its own ground (the four lakes and Bridge Creek) lies in a disc where
 * the region's heightfield is a stand in: flat at the banks' height, with the placeholder lake's
 * square dipping under its middle. That stand in is still a collider and still the layout's
 * height (`terrainHeight`), so wherever it held the walk over a location's water the player
 * stood on the water (0 to 0.37 m above a river 3.5 m deep at City River, on a creek 0.78 m deep
 * at Bridge Creek) and a swimmer was held up by it, the body lying on the surface. The chain's
 * place of the player has nothing to do with it: the ground is the location's wherever the
 * location is in the scene, whether the player traveled there or walked, drove, or swam in.
 *
 * Inside a disc the location's ground holds the walk up to `LOCATION_SEAM_METERS` short of its
 * rim (the location's ground reaches the rim, so the walk changes ground where both exist), and
 * over the location's water all the way to the rim, where the channel of a river or a creek
 * takes over with the same cross section. Pure over the mounted locations it is given;
 * presentation only.
 */

/** The ground of the walk at a point (`PlayerRig`'s walk filter and floor). */
export interface WalkGround {
  /** The mounted location whose ground holds the walk, or undefined out in the region. */
  readonly location: MountedLocation | undefined;
  /** True over a channel's ground (the creek, the City River past its area) in the region. */
  readonly channel: boolean;
}

type Loaded = Partial<Readonly<Record<LocationSlug, MountedLocation>>>;

/** The mounted location whose ground holds the walk at `point`, else undefined. */
export function walkLocationAt(loaded: Loaded, point: Place): MountedLocation | undefined {
  for (const location of Object.values(loaded)) {
    const disc = locationDisc(location.frame);
    const distance = Math.hypot(point.x - disc.x, point.z - disc.z);
    if (distance >= disc.radius) continue;
    if (distance < disc.radius - LOCATION_SEAM_METERS) return location;
    const { across, toward } = worldToFrame(location.frame, point.x, point.z);
    if (insideOutline(location.data.water.outline, across, toward)) return location;
  }
  return undefined;
}

/**
 * Development only: `window.__deepPullAreaGround = true` gives a location's ground only to a
 * player the chain puts there, as the walk did before, for before and after checks.
 */
function areaGroundOnly(): boolean {
  return (
    import.meta.env.DEV &&
    (globalThis as { __deepPullAreaGround?: boolean }).__deepPullAreaGround === true
  );
}

/**
 * The ground of the walk at `point` (see the module comment). `area` is the player's place on
 * chain, read only by the development switch above.
 */
export function walkGroundAt(loaded: Loaded, point: Place, area?: LocationId | 'road'): WalkGround {
  let location = walkLocationAt(loaded, point);
  if (location !== undefined && area !== undefined && areaGroundOnly()) {
    const own = area === 'road' || area === 0 ? undefined : loaded[lakeLocation(area)];
    if (own !== location || area === 'road' || !onLocationGround(area, point)) location = undefined;
  }
  return {
    location,
    channel: location === undefined && channelGround(loaded, point.x, point.z) !== undefined,
  };
}
