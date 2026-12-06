import { MIN_HALF_THICKNESS, type WorldSolid } from './solid-placement.ts';
import {
  bandOutline,
  convexHull2,
  type GroundPoint,
  type SolidGeometry,
  type SolidShape,
} from './solid-shapes.ts';

/**
 * A check that a fixed collider stands where something visible stands: the collider of a prop
 * must lie inside the box of the prop's drawn triangles, placed the way the renderer places
 * them. A collider that reaches past what is drawn is an invisible wall. Used by the tests
 * across every prop of the region; pure.
 */

/** An axis aligned box in world coordinates. */
export interface Bounds3 {
  readonly minX: number;
  readonly maxX: number;
  readonly minY: number;
  readonly maxY: number;
  readonly minZ: number;
  readonly maxZ: number;
}

/**
 * Where one drawn copy stands, as `InstanceBatch.push` and the scene's groups place it: its
 * base, its turn about +Y in radians, and its scale per axis.
 */
export interface DrawnPose {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly heading: number;
  readonly sx: number;
  readonly sy: number;
  readonly sz: number;
}

/** How far a collider may reach past its drawn box: thin parts are padded to a minimum. */
export const AUDIT_TOLERANCE_METERS = MIN_HALF_THICKNESS + 0.02;

function boundsOfPoints(points: Iterable<readonly [number, number, number]>): Bounds3 {
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (const [x, y, z] of points) {
    minX = Math.min(minX, x);
    maxX = Math.max(maxX, x);
    minY = Math.min(minY, y);
    maxY = Math.max(maxY, y);
    minZ = Math.min(minZ, z);
    maxZ = Math.max(maxZ, z);
  }
  return { minX, maxX, minY, maxY, minZ, maxZ };
}

/**
 * The box of a model's triangles (x, y, z per vertex, in its own frame) where one copy is drawn:
 * translation, then the turn about +Y, then the scale, the matrix of `InstanceBatch.push`.
 */
export function drawnBounds(positions: ArrayLike<number>, pose: DrawnPose): Bounds3 {
  const cos = Math.cos(pose.heading);
  const sin = Math.sin(pose.heading);
  function* points(): Generator<readonly [number, number, number]> {
    for (let at = 0; at + 2 < positions.length; at += 3) {
      const x = (positions[at] ?? 0) * pose.sx;
      const y = (positions[at + 1] ?? 0) * pose.sy;
      const z = (positions[at + 2] ?? 0) * pose.sz;
      yield [pose.x + cos * x + sin * z, pose.y + y, pose.z - sin * x + cos * z];
    }
  }
  return boundsOfPoints(points());
}

/** The box of a world collider. */
export function solidBounds(solid: WorldSolid): Bounds3 {
  switch (solid.kind) {
    case 'cylinder':
    case 'capsule': {
      const reach = solid.kind === 'capsule' ? solid.halfHeight + solid.radius : solid.halfHeight;
      return {
        minX: solid.x - solid.radius,
        maxX: solid.x + solid.radius,
        minY: solid.y - reach,
        maxY: solid.y + reach,
        minZ: solid.z - solid.radius,
        maxZ: solid.z + solid.radius,
      };
    }
    case 'cuboid': {
      const cos = Math.cos(solid.yaw);
      const sin = Math.sin(solid.yaw);
      const corners: [number, number, number][] = [];
      for (const sx of [-1, 1]) {
        for (const sz of [-1, 1]) {
          for (const sy of [-1, 1]) {
            const x = sx * solid.halfX;
            const z = sz * solid.halfZ;
            corners.push([
              solid.x + cos * x + sin * z,
              solid.y + sy * solid.halfY,
              solid.z - sin * x + cos * z,
            ]);
          }
        }
      }
      return boundsOfPoints(corners);
    }
    case 'hull': {
      const points: [number, number, number][] = [];
      for (let at = 0; at + 2 < solid.points.length; at += 3) {
        points.push([solid.points[at] ?? 0, solid.points[at + 1] ?? 0, solid.points[at + 2] ?? 0]);
      }
      return boundsOfPoints(points);
    }
  }
}

/**
 * Why a collider is not covered by its drawn box, or undefined when it is: each side it
 * reaches past by more than `tolerance` meters, named.
 */
export function uncoveredSides(
  solid: WorldSolid,
  drawn: Bounds3,
  tolerance = AUDIT_TOLERANCE_METERS,
): string | undefined {
  const box = solidBounds(solid);
  const sides: string[] = [];
  if (box.minX < drawn.minX - tolerance) sides.push(`-x by ${(drawn.minX - box.minX).toFixed(2)}`);
  if (box.maxX > drawn.maxX + tolerance) sides.push(`+x by ${(box.maxX - drawn.maxX).toFixed(2)}`);
  if (box.minY < drawn.minY - tolerance) sides.push(`-y by ${(drawn.minY - box.minY).toFixed(2)}`);
  if (box.maxY > drawn.maxY + tolerance) sides.push(`+y by ${(box.maxY - drawn.maxY).toFixed(2)}`);
  if (box.minZ < drawn.minZ - tolerance) sides.push(`-z by ${(drawn.minZ - box.minZ).toFixed(2)}`);
  if (box.maxZ > drawn.maxZ + tolerance) sides.push(`+z by ${(box.maxZ - drawn.maxZ).toFixed(2)}`);
  return sides.length === 0 ? undefined : sides.join(', ');
}

/**
 * The heights where a vehicle's hull and a walker meet a prop: from just above a curb to the top
 * of the tallest hull (the crane's, 1.4 m). Whatever a prop's collider covers in this band must
 * be drawn in it too: a box that reaches down under a sign's arms or a stall's awning stops a
 * vehicle at bumper height where nothing is drawn (bug 96: the pickup crashed into the empty
 * space under a junction signpost's arms).
 */
export const BUMPER_BAND: readonly [number, number] = [0.2, 1.4];

/**
 * How far a collider's footprint may reach past the drawn outline in the bumper band. Boxes and
 * hulls are simple shapes: a box reaches past a canoe's pointed bow, a hull past a rock's slope,
 * a building's wall outline past a recessed porch, by up to about 0.35 m (measured on the shipped
 * models). An invisible wall is wider: the signpost's box reached 1.18 m past its post.
 */
export const BUMPER_TOLERANCE_METERS = 0.35;

/**
 * Points around a shape's footprint on the ground, in the model's frame: for a hull, its points
 * between `low` and `high` (a rock's hull widens above the band where its top bulges out), or
 * all of them when none lies in the band.
 */
function shapeFootprint(shape: SolidShape, low: number, high: number): GroundPoint[] {
  switch (shape.kind) {
    case 'cylinder': {
      const points: GroundPoint[] = [];
      for (let step = 0; step < 16; step += 1) {
        const angle = (step / 16) * Math.PI * 2;
        points.push({
          x: shape.x + Math.cos(angle) * shape.radius,
          z: shape.z + Math.sin(angle) * shape.radius,
        });
      }
      return points;
    }
    case 'box':
      return [
        { x: shape.minX, z: shape.minZ },
        { x: shape.minX, z: shape.maxZ },
        { x: shape.maxX, z: shape.minZ },
        { x: shape.maxX, z: shape.maxZ },
      ];
    case 'hull': {
      const all: GroundPoint[] = [];
      const inBand: GroundPoint[] = [];
      for (let at = 0; at + 2 < shape.points.length; at += 3) {
        const point = { x: shape.points[at] ?? 0, z: shape.points[at + 2] ?? 0 };
        const y = shape.points[at + 1] ?? 0;
        all.push(point);
        if (y >= low && y <= high) inBand.push(point);
      }
      return inBand.length === 0 ? all : inBand;
    }
  }
}

/** Distance from a point to a convex polygon (counterclockwise seen from above); 0 inside. */
export function distanceOutside(point: GroundPoint, polygon: readonly GroundPoint[]): number {
  if (polygon.length === 0) return Infinity;
  if (polygon.length === 1) {
    const only = polygon[0] ?? point;
    return Math.hypot(point.x - only.x, point.z - only.z);
  }
  let inside = polygon.length >= 3;
  let nearest = Infinity;
  for (let index = 0; index < polygon.length; index += 1) {
    const a = polygon[index] ?? point;
    const b = polygon[(index + 1) % polygon.length] ?? point;
    const ex = b.x - a.x;
    const ez = b.z - a.z;
    // `convexHull2` turns one way: a point on the outer side of any edge is outside.
    if (ex * (point.z - a.z) - ez * (point.x - a.x) < 0) inside = false;
    const length = ex * ex + ez * ez;
    const t =
      length === 0
        ? 0
        : Math.max(0, Math.min(1, ((point.x - a.x) * ex + (point.z - a.z) * ez) / length));
    nearest = Math.min(nearest, Math.hypot(point.x - (a.x + ex * t), point.z - (a.z + ez * t)));
  }
  return inside ? 0 : nearest;
}

/**
 * How far, in meters, a measured collider (in the model's frame) reaches past the convex outline
 * of the model's triangles in the bumper band: 0 when the collider stands only where something
 * is drawn at the heights a hull or a walker meets it. A collider that does not reach down into
 * the band (an arm, an awning on its own) is not checked; undefined when the model draws nothing
 * in the band at all while the collider reaches into it.
 */
export function bumperOverhang(
  shape: SolidShape,
  geometry: SolidGeometry,
  band: readonly [number, number] = BUMPER_BAND,
): number | undefined {
  const low = Math.max(band[0], shape.bottom);
  const high = Math.min(band[1], shape.top);
  if (high <= low) return 0;
  const outline = convexHull2(bandOutline(geometry, low, high));
  if (outline.length === 0) return undefined;
  let worst = 0;
  for (const point of shapeFootprint(shape, low, high)) {
    worst = Math.max(worst, distanceOutside(point, outline));
  }
  return worst;
}
