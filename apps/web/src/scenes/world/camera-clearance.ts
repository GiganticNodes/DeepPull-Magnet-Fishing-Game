import { Vec3 } from 'playcanvas';
import { useMemo } from 'react';

import { usePhysics } from '../../engine/physics/physics-context.ts';
import { CAMERA_RAY_GROUPS } from '../../systems/collision/collision-groups.ts';

/** The camera keeps this far in front of the wall it would otherwise go behind, in meters. */
export const CAMERA_WALL_CLEARANCE = 0.35;
/** A pulled in camera never comes closer to its target than this, in meters. */
export const CAMERA_MIN_DISTANCE = 1.2;

// Scratch direction of the ray: one camera pulls in per frame callback, never nested.
const DIRECTION = new Vec3();

/**
 * Pulls a camera in front of walls (ADR 0003: cheap, one ray per frame): a ray from the point
 * the camera looks at to where it wants to be, meeting the ground, the structures, buildings,
 * and rocks (`CAMERA_RAY_GROUPS`), never a moving body (the vehicle, the player), a trunk, a
 * post, or a character. Returns a function that moves `goal` in place and tells whether it did.
 */
export function useCameraClearance(): (target: Vec3, goal: Vec3) => boolean {
  const { world, rapier } = usePhysics();
  return useMemo(() => {
    const ray = new rapier.Ray({ x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 1 });
    // A bitwise or of two flags is typed as a plain number.
    const flags = (rapier.QueryFilterFlags.EXCLUDE_DYNAMIC |
      rapier.QueryFilterFlags.EXCLUDE_KINEMATIC |
      rapier.QueryFilterFlags.EXCLUDE_SENSORS) as Parameters<typeof world.castRay>[3];
    return (target: Vec3, goal: Vec3): boolean => {
      DIRECTION.sub2(goal, target);
      const reach = DIRECTION.length();
      if (reach < 1e-3) return false;
      DIRECTION.mulScalar(1 / reach);
      ray.origin.x = target.x;
      ray.origin.y = target.y;
      ray.origin.z = target.z;
      ray.dir.x = DIRECTION.x;
      ray.dir.y = DIRECTION.y;
      ray.dir.z = DIRECTION.z;
      const hit = world.castRay(ray, reach, true, flags, CAMERA_RAY_GROUPS);
      if (hit === null) return false;
      const distance = Math.max(CAMERA_MIN_DISTANCE, hit.timeOfImpact - CAMERA_WALL_CLEARANCE);
      if (distance >= reach) return false;
      goal.copy(target).addScaled(DIRECTION, distance);
      return true;
    };
  }, [world, rapier]);
}
