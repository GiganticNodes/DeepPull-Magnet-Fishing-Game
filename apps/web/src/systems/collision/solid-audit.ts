import { MIN_HALF_THICKNESS, type WorldSolid } from './solid-placement.ts';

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
