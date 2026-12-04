import { WATER_LEVEL } from '@deeppull/game-data';

import { channelCorridors, channelDistance, type ChannelCorridor } from '../world-layout.ts';
import { waterSpan } from './channel-mesh.ts';
import { SHORE_MARGIN_METERS, worldToFrame, type LocationData } from './location-data.ts';

/**
 * Whether the region's own ground (its terrain heightfield, outside every mounted location) is
 * under water at a point, for the player on foot and the way out of the vehicle. The heightfield
 * goes under the water of a placeholder lake, so its height tells; but the channels (the creek
 * under the bridge, the City River beyond its area) draw a ground and water of their own over a
 * heightfield that stays flat at the banks' height, so there the corridor tells instead. Pure.
 */

/** The City River while its location is in the scene: its cross section and water level. */
export interface RiverWater {
  readonly data: Pick<LocationData, 'river' | 'water'>;
}

/** True when the point of the river corridor lies over the river's water. */
function overRiver(corridor: ChannelCorridor, river: RiverWater, x: number, z: number): boolean {
  const section = river.data.river?.crossSection;
  if (section === undefined) return false;
  const span = waterSpan(section, river.data.water.level);
  if (span === undefined) return false;
  const { across, toward } = worldToFrame(corridor, x, z);
  return Math.abs(across) <= corridor.halfLength && toward >= span[0] && toward <= span[1];
}

/**
 * True when the region's heightfield at `(x, z)`, found at height `y`, lies under water: a
 * placeholder lake's water, the creek's corridor, or the water of the City River when its
 * location (and so its channel) is in the scene; without it the region draws no river there.
 */
export function regionGroundWet(
  x: number,
  z: number,
  y: number,
  river: RiverWater | undefined,
): boolean {
  if (y < WATER_LEVEL + SHORE_MARGIN_METERS) return true;
  for (const corridor of channelCorridors()) {
    if (corridor.id === 'creek') {
      if (channelDistance(corridor, x, z) <= 0) return true;
    } else if (river !== undefined && overRiver(corridor, river, x, z)) {
      return true;
    }
  }
  return false;
}
