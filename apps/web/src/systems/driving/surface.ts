import { NARROW_ROAD_METERS, WIDE_ROAD_METERS } from '@deeppull/game-data';

import { areaAt, nearestRoad } from '../world-layout.ts';
import { SURFACE_GRIP, type Surface, type SurfaceGrip } from './powertrain.ts';

/**
 * The ground under a vehicle, from the world layout alone (pure, cheap enough for every physics
 * step: a bucketed road lookup and a few circle tests). The wide roads and Town are paved; the
 * narrow country tracks (`surfaceOf` of `terrain/road-mesh.ts` draws them as dirt ruts) and a
 * lake's area ride like gravel; everything else (fields, hills, verges) is grass. A road's
 * shoulder still counts as the road, so that a wheel on the edge line does not lose speed.
 */

/** Past the road's edge this far, a vehicle is on the verge. */
export const ROAD_SHOULDER_METERS = 0.75;
/** Roads wider than this are asphalt, narrower ones dirt tracks (as `road-mesh.ts` draws them). */
const PAVED_WIDTH = (WIDE_ROAD_METERS + NARROW_ROAD_METERS) / 2;

/** The kind of ground at a point of the region. */
export function surfaceAt(x: number, z: number): Surface {
  const area = areaAt(x, z);
  if (area === 0) return 'asphalt';
  const road = nearestRoad(x, z);
  if (road.edge <= ROAD_SHOULDER_METERS) return road.width > PAVED_WIDTH ? 'asphalt' : 'gravel';
  return area === undefined ? 'grass' : 'gravel';
}

/** What the ground at a point does to a vehicle (`SURFACE_GRIP`). */
export function surfaceGripAt(x: number, z: number): SurfaceGrip {
  return SURFACE_GRIP[surfaceAt(x, z)];
}
