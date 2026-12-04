import type {
  Rapier,
  RapierCollider,
  RapierRigidBody,
  RapierWorld,
} from '../../engine/physics/rapier.ts';
import { WALK_GROUPS } from '../../systems/collision/collision-groups.ts';
import type { WaterSurface } from '../../systems/locations/water-surface.ts';
import {
  CLIMB_INSET_METERS,
  CLIMB_MAX_ABOVE_WATER,
  type EdgeFacts,
} from '../../systems/player/swim.ts';
import { forwardOf } from '../../systems/world-layout.ts';
import { CAPSULE_CENTER, CAPSULE_HALF_HEIGHT, CAPSULE_RADIUS } from './on-foot.ts';

/**
 * The physics side of the player in water: the bed under the player at a location (its ground
 * collider under the surface) and the edge in front of a swimmer (`systems/player/swim.ts`
 * decides whether it can be climbed). Rays and a capsule test against the colliders the walk
 * meets. Allocates its rays and shapes once.
 */

/** The bed ray reaches this far under the surface: deeper than the deepest location. */
const BED_REACH_METERS = 30;
/** The edge is looked for this far in front of the swimmer's middle, in meters. */
const EDGE_AHEAD_METERS = CAPSULE_RADIUS + CLIMB_INSET_METERS + 0.25;
/** The ground between the swimmer and the edge is sampled this far in front of its middle. */
const NEAR_AHEAD_METERS = CAPSULE_RADIUS + 0.12;

export interface EdgeProbe {
  readonly facts: EdgeFacts;
  /** Where the figure stands up on the edge. */
  readonly stand: { readonly x: number; readonly y: number; readonly z: number };
}

export interface WaterProbe {
  /**
   * The bed under `(x, z)` in `water`: the region knows it for a channel or a placeholder lake;
   * at a location a ray from just under the surface onto its colliders finds it (a dock's deck
   * above the water is never the bed). Undefined over nothing.
   */
  bed(water: WaterSurface, x: number, z: number): number | undefined;
  /** The edge in front of a swimmer at `(x, z)` facing `heading`. */
  edge(
    x: number,
    z: number,
    heading: number,
    level: number,
    feet: number,
    keep: (collider: RapierCollider) => boolean,
    own: RapierRigidBody,
  ): EdgeProbe;
}

export function createWaterProbe(world: RapierWorld, rapier: Rapier): WaterProbe {
  const down = new rapier.Ray({ x: 0, y: 0, z: 0 }, { x: 0, y: -1, z: 0 });
  const up = new rapier.Ray({ x: 0, y: 0, z: 0 }, { x: 0, y: 1, z: 0 });
  const capsule = new rapier.Capsule(CAPSULE_HALF_HEIGHT, CAPSULE_RADIUS * 0.9);
  const upright = { x: 0, y: 0, z: 0, w: 1 };
  const center = { x: 0, y: 0, z: 0 };

  const solid = (collider: RapierCollider): boolean => {
    if (collider.isSensor()) return false;
    const body = collider.parent();
    return body === null || body.isFixed();
  };

  const castDown = (
    x: number,
    z: number,
    top: number,
    reach: number,
    keep: (collider: RapierCollider) => boolean,
  ) => {
    down.origin.x = x;
    down.origin.y = top;
    down.origin.z = z;
    const hit = world.castRayAndGetNormal(
      down,
      reach,
      true,
      undefined,
      WALK_GROUPS,
      undefined,
      undefined,
      (collider) => solid(collider) && keep(collider),
    );
    return hit === null ? undefined : { y: top - hit.timeOfImpact, flatness: hit.normal.y };
  };

  return {
    bed(water, x, z) {
      if (water.bed !== undefined) return water.bed;
      const location = water.location;
      if (location === undefined) return undefined;
      return castDown(x, z, water.level - 0.02, BED_REACH_METERS, (collider) =>
        location.colliders.has(collider.handle),
      )?.y;
    },
    edge(x, z, heading, level, feet, keep, own) {
      const ahead = forwardOf(heading);
      const top = level + CLIMB_MAX_ABOVE_WATER + 0.4;
      const reach = top - (level - 1);
      const ex = x + ahead.x * EDGE_AHEAD_METERS;
      const ez = z + ahead.z * EDGE_AHEAD_METERS;
      const edgeTop = castDown(ex, ez, top, reach, keep);
      const near = castDown(
        x + ahead.x * NEAR_AHEAD_METERS,
        z + ahead.z * NEAR_AHEAD_METERS,
        top,
        reach + 2,
        keep,
      );
      let headroom = false;
      if (edgeTop !== undefined) {
        // Nothing overhead, and a standing player fits there.
        up.origin.x = ex;
        up.origin.y = edgeTop.y + 0.05;
        up.origin.z = ez;
        const overhead = world.castRay(
          up,
          1.8,
          true,
          undefined,
          WALK_GROUPS,
          undefined,
          own,
          solid,
        );
        center.x = ex;
        center.y = edgeTop.y + CAPSULE_CENTER + 0.06;
        center.z = ez;
        const blocked = world.intersectionWithShape(
          center,
          upright,
          capsule,
          undefined,
          WALK_GROUPS,
          undefined,
          own,
          (collider) => solid(collider) && keep(collider),
        );
        headroom = overhead === null && blocked === null;
      }
      return {
        facts: { level, feet, top: edgeTop, near: near?.y, headroom },
        stand: { x: ex, y: edgeTop?.y ?? level, z: ez },
      };
    },
  };
}
