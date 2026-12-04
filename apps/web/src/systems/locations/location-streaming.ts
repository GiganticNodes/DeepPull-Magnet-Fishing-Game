import { LAKE_AREA_RADIUS_METERS, type Place } from '../world-layout.ts';

/**
 * When a fishing location streams in and when it is drawn (ADR 0003, "stream, do not mount
 * everything"). A location's files load once the camera comes within reach of its area: the
 * load radius of the quality preset plus the area itself plus a margin, so its ground is in the
 * scene before the fog lets the player see that far. Once loaded it stays: coming and going is
 * the visibility of its root, never a remount, because mounting compiles materials again and
 * rebuilds its colliders. Loaded, it is drawn while the camera is within the same reach plus a
 * margin, so it never pops in at the edge of the fog. Pure.
 */

/** A location starts to load this far past the load radius and its own area. */
export const STREAM_MARGIN_METERS = 60;
/** A loaded location stays drawn this far past the load radius and its own area. */
export const DRAW_MARGIN_METERS = 120;

/** How far from a location's center the camera makes it load. */
export function streamInDistance(loadRadius: number): number {
  return loadRadius + LAKE_AREA_RADIUS_METERS + STREAM_MARGIN_METERS;
}

/** True once the camera is close enough to a location's center for it to load. */
export function shouldStreamIn(camera: Place, center: Place, loadRadius: number): boolean {
  return Math.hypot(camera.x - center.x, camera.z - center.z) <= streamInDistance(loadRadius);
}

/** True while a loaded location is drawn: the camera is within its draw distance. */
export function locationVisible(camera: Place, center: Place, loadRadius: number): boolean {
  return (
    Math.hypot(camera.x - center.x, camera.z - center.z) <
    loadRadius + LAKE_AREA_RADIUS_METERS + DRAW_MARGIN_METERS
  );
}
