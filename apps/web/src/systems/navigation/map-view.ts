/**
 * How a 2D map shows the world (the minimap of the HUD and the full map): which world point is
 * at the middle of the drawing, how many pixels a meter takes, and how far the map is turned.
 * Pure, and free of allocations: every function writes into an object the caller keeps.
 *
 * The world lies in the XZ plane with north at -Z (`world-layout.ts`). An unturned map has
 * north up and east (+X) to the right, so a world step of `(dx, dz)` is a screen step of
 * `(dx, dz)` times the scale. A turned map turns that step clockwise on screen by `rotation`,
 * the way `CanvasRenderingContext2D.rotate` turns.
 */

/** A point that a function writes into. */
export interface MutablePoint {
  x: number;
  y: number;
}

/** What a map shows and how. Mutable: a draw loop keeps one and moves it. */
export interface MapView {
  /** The world point at the middle of the drawing. */
  cx: number;
  cz: number;
  /** Pixels per meter. */
  scale: number;
  /** Clockwise turn of the map on screen, in radians. 0 keeps north up. */
  rotation: number;
  /** Size of the drawing in pixels. */
  width: number;
  height: number;
}

export function createMapView(): MapView {
  return { cx: 0, cz: 0, scale: 1, rotation: 0, width: 1, height: 1 };
}

export function createPoint(): MutablePoint {
  return { x: 0, y: 0 };
}

/**
 * The canvas transform of a view, `[a, b, c, d, e, f]` for `setTransform`: world meters in,
 * pixels out. Written into `out` and returned.
 */
export function viewMatrix(view: MapView, out: Float64Array): Float64Array {
  const cos = Math.cos(view.rotation) * view.scale;
  const sin = Math.sin(view.rotation) * view.scale;
  out[0] = cos;
  out[1] = sin;
  out[2] = -sin;
  out[3] = cos;
  out[4] = view.width / 2 - (cos * view.cx - sin * view.cz);
  out[5] = view.height / 2 - (sin * view.cx + cos * view.cz);
  return out;
}

/** The pixel of a world point. Written into `out` and returned. */
export function worldToScreen(
  view: MapView,
  x: number,
  z: number,
  out: MutablePoint,
): MutablePoint {
  const dx = (x - view.cx) * view.scale;
  const dz = (z - view.cz) * view.scale;
  const cos = Math.cos(view.rotation);
  const sin = Math.sin(view.rotation);
  out.x = view.width / 2 + dx * cos - dz * sin;
  out.y = view.height / 2 + dx * sin + dz * cos;
  return out;
}

/** The world point of a pixel, `x` for X and `y` for Z. Written into `out` and returned. */
export function screenToWorld(
  view: MapView,
  sx: number,
  sy: number,
  out: MutablePoint,
): MutablePoint {
  const dx = sx - view.width / 2;
  const dy = sy - view.height / 2;
  const cos = Math.cos(view.rotation);
  const sin = Math.sin(view.rotation);
  out.x = view.cx + (dx * cos + dy * sin) / view.scale;
  out.y = view.cz + (-dx * sin + dy * cos) / view.scale;
  return out;
}

/**
 * The turn that puts a heading at the top of the map: the camera's heading on the minimap, so
 * what lies ahead on screen lies ahead on the map. Heading 0 points to +Z, which an unturned
 * map shows pointing down, so the turn is half a circle more than the heading.
 */
export function rotationForHeading(heading: number): number {
  return Math.atan2(Math.sin(heading + Math.PI), Math.cos(heading + Math.PI));
}

/** The angle on screen of a heading on a map turned by `rotation`, clockwise from up. */
export function screenAngleOf(heading: number, rotation: number): number {
  // On an unturned map heading 0 points down and heading PI / 2 (east) points right: the
  // heading turns the other way round than the screen angle.
  return Math.PI - heading + rotation;
}

/**
 * Keeps the middle of the view where it shows the world: the middle stays within `bounds`.
 * Used by the full map so that panning never leaves the region.
 */
export function clampViewCenter(
  view: MapView,
  bounds: {
    readonly minX: number;
    readonly maxX: number;
    readonly minZ: number;
    readonly maxZ: number;
  },
): void {
  view.cx = Math.min(bounds.maxX, Math.max(bounds.minX, view.cx));
  view.cz = Math.min(bounds.maxZ, Math.max(bounds.minZ, view.cz));
}

/**
 * Zooms the view by `factor` about a pixel, so the world point under that pixel stays under it
 * (the wheel and the pinch of the full map). The scale stays within `[minScale, maxScale]`.
 */
export function zoomAbout(
  view: MapView,
  factor: number,
  sx: number,
  sy: number,
  minScale: number,
  maxScale: number,
  scratch: MutablePoint,
): void {
  const before = screenToWorld(view, sx, sy, scratch);
  const bx = before.x;
  const bz = before.y;
  view.scale = Math.min(maxScale, Math.max(minScale, view.scale * factor));
  const after = screenToWorld(view, sx, sy, scratch);
  view.cx += bx - after.x;
  view.cz += bz - after.y;
}

/** Moves the view so the world follows a drag of `(dx, dy)` pixels. */
export function panBy(view: MapView, dx: number, dy: number): void {
  const cos = Math.cos(view.rotation);
  const sin = Math.sin(view.rotation);
  view.cx -= (dx * cos + dy * sin) / view.scale;
  view.cz -= (-dx * sin + dy * cos) / view.scale;
}

// The minimap's zoom.

/** Meters from the player to the edge of the minimap on foot. */
export const ON_FOOT_RANGE_METERS = 70;
/** Meters to the edge at the wheel while standing still, and at full speed. */
export const PARKED_RANGE_METERS = 110;
export const CRUISING_RANGE_METERS = 340;
/** The speed at which the minimap shows its widest view, m/s (about 90 km/h). */
export const CRUISING_SPEED = 25;
/** How fast the minimap's range follows the speed; higher is snappier. */
export const RANGE_DAMPING = 1.5;

/**
 * Meters from the middle to the edge of the minimap: a close view on foot, and at the wheel a
 * view that opens up with the speed, like a racing game, so the next bend shows in time.
 */
export function minimapRange(speed: number, driving: boolean): number {
  if (!driving) return ON_FOOT_RANGE_METERS;
  const share = Math.min(1, Math.abs(Number.isFinite(speed) ? speed : 0) / CRUISING_SPEED);
  // Eased, so slow driving in Town keeps a close view.
  const eased = share * share * (3 - 2 * share);
  return PARKED_RANGE_METERS + (CRUISING_RANGE_METERS - PARKED_RANGE_METERS) * eased;
}

/** Moves the shown range toward the target range, independent of the frame rate. */
export function followRange(current: number, target: number, seconds: number): number {
  if (!Number.isFinite(current) || current <= 0) return target;
  return current + (target - current) * (1 - Math.exp(-RANGE_DAMPING * Math.max(0, seconds)));
}
