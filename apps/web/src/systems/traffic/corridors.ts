import { roadEdgeDistance } from '../world-layout.ts';

/**
 * The space the moving life of the roads needs, for the code that sets things down beside them
 * (the roadside props, the lots): the carriageway the ambient cars drive, turn around, and pass
 * on, and the shoulder beside it where the residents walk. A prop whose footprint keeps out of
 * it never stands in a car's or a walker's way. Pure.
 *
 * The cars keep to the carriageway, reaching at most `TURN_SHOULDER_METERS` (0.3 m, `k-turn.ts`)
 * past its edge while they turn around; the walkers' line runs `WALK_LINE_METERS` past the edge,
 * and a walker takes `WALKER_RADIUS_METERS` either side of it.
 */

/** The strip past the road's edge that stays free, in meters (the audit's shoulder). */
export const TRAFFIC_SHOULDER_METERS = 0.5;
/** The residents' walking line runs this far past the road's edge, in meters. */
export const WALK_LINE_METERS = 0.2;
/** Half the room a walker takes across the line, in meters. */
export const WALKER_RADIUS_METERS = 0.3;

/**
 * True when a footprint of `radius` around (`x`, `z`) keeps out of the carriageway and its
 * shoulder: clear of the cars and of the residents' walking line.
 */
export function clearOfTraffic(x: number, z: number, radius: number): boolean {
  return roadEdgeDistance(x, z) - radius >= TRAFFIC_SHOULDER_METERS;
}

/** True on the carriageway itself (the road surface), where only moving cars may be. */
export function onCarriageway(x: number, z: number): boolean {
  return roadEdgeDistance(x, z) <= 0;
}
