import { drawnGroundHeight } from '../terrain/drawn-ground.ts';
import { nearChannel } from '../world-layout.ts';
import type { ArcHeight } from './ground-skirt.ts';
import { frameToWorld, type LocationFrame } from './location-data.ts';

/**
 * Where the skirt of a location's ground meets the region terrain on the circle (ADR 0008
 * seams): at the terrain's drawn height, so the two grounds join without a step for the sky to
 * show through. Inside a channel the terrain has a hole of its own and the channel draws the
 * ground, so there the skirt keeps the rim's height.
 *
 * The ground lies at the frame origin, turned by the heading: a point `(x, z)` of its plane is
 * the frame point `(across, toward) = (-x, z)`. Pure.
 */
export function terrainArcHeight(frame: LocationFrame): ArcHeight {
  return (x, z, rimHeight) => {
    const world = frameToWorld(frame, -x, z);
    if (nearChannel(world.x, world.z, 0)) return rimHeight;
    return drawnGroundHeight(world.x, world.z);
  };
}
