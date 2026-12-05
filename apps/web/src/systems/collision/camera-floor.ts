/**
 * The floor of an eased camera. The on foot and the chase cameras keep their goal over the
 * ground, then ease toward it from where they were; a straight path between two points over a
 * crest runs under the crest, so the eased camera itself dipped into a hill while it caught up
 * with its goal. Under the ground the terrain's faces turn away from it and are not drawn, and
 * the sky shows through the hill. Pure.
 */

/** Never closer to the ground than this, in meters: well past the cameras' near planes. */
export const EASED_CAMERA_FLOOR_METERS = 0.4;

/** The height an eased camera at `y` may take over ground at `ground`. */
export function cameraOverGround(
  y: number,
  ground: number,
  clearance: number = EASED_CAMERA_FLOOR_METERS,
): number {
  return Math.max(y, ground + clearance);
}
