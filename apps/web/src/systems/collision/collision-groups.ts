import { interactionGroups } from '../../engine/physics/colliders.tsx';
import type { SolidSize } from './solid-rules.ts';

/**
 * The collision groups of the world (Rapier interaction groups: memberships in the high 16
 * bits, the groups a collider meets in the low 16). Every collider meets every group, so the
 * player's walk and the vehicle stop at anything solid; the groups only let the queries choose:
 * the cameras pull in for the ground, the structures, buildings, and rocks, never for a trunk, a
 * post, or a character that passes between them and the player. Colliders made before the
 * groups (terrain, location structures, the bodies) keep Rapier's default of every group, so
 * they count as `world` for every query.
 */
export const COLLISION_GROUP = {
  /** The ground and the structures (the default of every collider without groups). */
  world: 0,
  /** Buildings and rocks: they block the view as they block the walk. */
  bulk: 1,
  /** Trunks, posts, signs, fences, benches, pumps. */
  thin: 2,
  /** The characters of Town and the angler. */
  character: 3,
  /**
   * The vehicle's ramps onto a raised forecourt: only the wheels and the hull meet them; the
   * walk, the cameras, and the animals pass through.
   */
  ramp: 4,
  /**
   * The walk's wedges over the risers of steps and slabs: the walk and the vehicle meet them,
   * the cameras pass through.
   */
  stair: 5,
  /** Rays and shape casts of the cameras. */
  query: 15,
} as const;

/** The groups of a solid prop: a member of its size, meeting everything. */
export function solidGroups(size: SolidSize): number {
  return interactionGroups(size === 'bulk' ? COLLISION_GROUP.bulk : COLLISION_GROUP.thin);
}

/** The groups of a character's capsule. */
export const CHARACTER_GROUPS = interactionGroups(COLLISION_GROUP.character);

/** The groups of a vehicle ramp: a member of its own group, meeting everything. */
export const RAMP_GROUPS = interactionGroups(COLLISION_GROUP.ramp);

/** The groups of a stair wedge: a member of its own group, meeting everything. */
export const STAIR_GROUPS = interactionGroups(COLLISION_GROUP.stair);

/** What the walk meets: everything solid and the stair wedges, but the vehicle's ramps. */
export const WALK_GROUPS = interactionGroups(COLLISION_GROUP.query, [
  COLLISION_GROUP.world,
  COLLISION_GROUP.bulk,
  COLLISION_GROUP.thin,
  COLLISION_GROUP.character,
  COLLISION_GROUP.stair,
]);

/** What a camera ray meets: the ground, the structures, buildings, and rocks. */
export const CAMERA_RAY_GROUPS = interactionGroups(COLLISION_GROUP.query, [
  COLLISION_GROUP.world,
  COLLISION_GROUP.bulk,
]);

/** True when a query of `query` groups meets a collider of `collider` groups (Rapier's rule). */
export function groupsMeet(query: number, collider: number): boolean {
  const queryMembers = query >>> 16;
  const queryFilter = query & 0xffff;
  const colliderMembers = collider >>> 16;
  const colliderFilter = collider & 0xffff;
  return (queryMembers & colliderFilter) !== 0 && (colliderMembers & queryFilter) !== 0;
}
