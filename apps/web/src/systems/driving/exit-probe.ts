import { useMemo } from 'react';

import {
  CAPSULE_CENTER,
  CAPSULE_HALF_HEIGHT,
  CAPSULE_RADIUS,
} from '../../entities/player/on-foot.ts';
import { lakeLocation } from '../../assets/manifest.ts';
import { liveColliders } from '../../engine/physics/live-collider.ts';
import { usePhysics } from '../../engine/physics/physics-context.ts';
import type { Rapier, RapierCollider, RapierWorld } from '../../engine/physics/rapier.ts';
import { useLocationStore, type MountedLocation } from '../../state/location-store.ts';
import { WALK_GROUPS } from '../collision/collision-groups.ts';
import { insideDisc, isDryFooting, locationDisc } from '../locations/location-data.ts';
import { regionGroundWet } from '../locations/region-water.ts';
import type { ExitGround, ExitProbe, Point3 } from './exit-placement.ts';

/**
 * The physics side of `exit-placement.ts`: rays and a capsule test against the colliders the
 * walk meets, in the world of the scene. The vehicle the player gets out of is left out of the
 * ground and the overlap (it is the body whose origin stands at the vehicle's position); the
 * roof ray meets only it. A disabled body (the player's capsule while it drives) is left out
 * everywhere. Wherever a location is mounted, its own ground stands in for the
 * region's heightfield, as for the on foot rig, and its water level says what is wet.
 */

/** The farthest a ground ray reaches down, in meters: from over a deck to the bed of a creek. */
const GROUND_REACH_METERS = 12;
/** The overlap test lifts the capsule this far off the ground, so a slope does not touch it. */
const OVERLAP_LIFT_METERS = 0.2;
/**
 * A moving body whose origin lies this close to the vehicle's position is the vehicle: the
 * position is the one the last physics step reported, and the body may have moved on since (it
 * rolls, it settles on its springs); no other body ever stands this deep inside the vehicle.
 */
const SAME_BODY_METERS = 0.5;

/** The way out probes of the physics world of the scene. */
export interface GroundProbe {
  /** The probe of the way out of the vehicle standing at `vehicle` (its chassis origin). */
  exit(vehicle: Point3): ExitProbe;
}

function mountedLocations(): readonly MountedLocation[] {
  return Object.values(useLocationStore.getState().loaded);
}

/** Builds a ground probe on a physics world. Allocates its ray and shape once. */
export function createGroundProbe(world: RapierWorld, rapier: Rapier): GroundProbe {
  const ray = new rapier.Ray({ x: 0, y: 0, z: 0 }, { x: 0, y: -1, z: 0 });
  const segment = new rapier.Ray({ x: 0, y: 0, z: 0 }, { x: 1, y: 0, z: 0 });
  const capsule = new rapier.Capsule(CAPSULE_HALF_HEIGHT, CAPSULE_RADIUS);
  const upright = { x: 0, y: 0, z: 0, w: 1 };
  const center = { x: 0, y: 0, z: 0 };

  /**
   * A collider the scene still has: Rapier's queries keep meeting a disabled body (0.19.2), so
   * the player's own walking capsule, disabled where it got in while it drives, would stand at
   * the driver's door and close it (bug 19).
   */
  const enabled = liveColliders(world);
  const live = (collider: RapierCollider): boolean => !collider.isSensor() && enabled(collider);

  const isBodyAt = (collider: RapierCollider, at: Point3 | undefined): boolean => {
    if (at === undefined) return false;
    const body = collider.parent();
    if (body === null || body.isFixed()) return false;
    const origin = body.translation();
    return Math.hypot(origin.x - at.x, origin.y - at.y, origin.z - at.z) <= SAME_BODY_METERS;
  };

  /** A heightfield where a mounted location brings its own ground does not count. */
  const coveredHeightfield = (
    collider: RapierCollider,
    locations: readonly MountedLocation[],
    x: number,
    z: number,
  ): boolean =>
    collider.shapeType() === rapier.ShapeType.HeightField &&
    locations.some((location) => insideDisc(locationDisc(location.frame), x, z));

  const cast = (
    x: number,
    z: number,
    top: number,
    keep: (collider: RapierCollider) => boolean,
  ): { readonly y: number; readonly collider: RapierCollider } | undefined => {
    ray.origin.x = x;
    ray.origin.y = top;
    ray.origin.z = z;
    const hit = world.castRay(
      ray,
      GROUND_REACH_METERS,
      true,
      undefined,
      WALK_GROUPS,
      undefined,
      undefined,
      (collider) => live(collider) && keep(collider),
    );
    if (hit === null) return undefined;
    return { y: top - hit.timeOfImpact, collider: hit.collider };
  };

  const groundAt = (
    x: number,
    z: number,
    top: number,
    vehicle: Point3 | undefined,
  ): ExitGround | undefined => {
    const locations = mountedLocations();
    const hit = cast(
      x,
      z,
      top,
      (collider) => !isBodyAt(collider, vehicle) && !coveredHeightfield(collider, locations, x, z),
    );
    if (hit === undefined) return undefined;
    const owner = locations.find((location) => location.colliders.has(hit.collider.handle));
    if (owner !== undefined) {
      return { y: hit.y, wet: !isDryFooting(hit.y, owner.data.water.level) };
    }
    if (hit.collider.shapeType() !== rapier.ShapeType.HeightField) return { y: hit.y, wet: false };
    const river = useLocationStore.getState().loaded[lakeLocation(3)];
    return { y: hit.y, wet: regionGroundWet(x, z, hit.y, river) };
  };

  return {
    exit: (vehicle) => ({
      ground: (x, z, top) => groundAt(x, z, top, vehicle),
      crosses: (from, to) => {
        const length = Math.hypot(to.x - from.x, to.y - from.y, to.z - from.z);
        if (length < 1e-6) return false;
        segment.origin.x = from.x;
        segment.origin.y = from.y;
        segment.origin.z = from.z;
        segment.dir.x = (to.x - from.x) / length;
        segment.dir.y = (to.y - from.y) / length;
        segment.dir.z = (to.z - from.z) / length;
        const locations = mountedLocations();
        const hit = world.castRay(
          segment,
          length,
          true,
          undefined,
          WALK_GROUPS,
          undefined,
          undefined,
          (collider) =>
            live(collider) &&
            !isBodyAt(collider, vehicle) &&
            !coveredHeightfield(collider, locations, from.x, from.z),
        );
        return hit !== null;
      },
      vehicleTop: (x, z, top) => cast(x, z, top, (collider) => isBodyAt(collider, vehicle))?.y,
      blocked: (x, y, z) => {
        center.x = x;
        center.y = y + CAPSULE_CENTER + OVERLAP_LIFT_METERS;
        center.z = z;
        const locations = mountedLocations();
        const hit = world.intersectionWithShape(
          center,
          upright,
          capsule,
          undefined,
          WALK_GROUPS,
          undefined,
          undefined,
          (collider) =>
            live(collider) &&
            !isBodyAt(collider, vehicle) &&
            !coveredHeightfield(collider, locations, x, z),
        );
        return hit !== null;
      },
    }),
  };
}

/** The ground probe of the physics world of the scene. */
export function useGroundProbe(): GroundProbe {
  const { world, rapier } = usePhysics();
  return useMemo(() => createGroundProbe(world, rapier), [world, rapier]);
}
