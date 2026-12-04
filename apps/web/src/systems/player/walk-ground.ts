import { interactionGroups } from '../../engine/physics/colliders.tsx';
import type { Rapier, RapierCollider, RapierWorld } from '../../engine/physics/rapier.ts';
import { COLLISION_GROUP } from '../collision/collision-groups.ts';

/**
 * The ground the player on foot stands on out in the region: the highest walkable surface under
 * a point, the terrain's heightfields, the road ribbons, and the structures of the locations (a
 * raised road, the approaches and the deck of the old bridge), found by a ray onto the fixed
 * colliders of the world group. `terrainHeight` alone is the layout's ground: a road raised
 * over it would swallow the player's legs. Props (trunks, posts, benches), buildings, characters,
 * the vehicle, and the animals are not ground: the walk meets them, but never stands up on them
 * through this ray. Off chain only.
 */

/** A player found this far or less under the ground is lifted onto it, in meters. */
export const GROUND_LIFT_METERS = 0.6;
/** A player stands up on the highest ground at most this far above the terrain, in meters. */
export const SPAWN_RISE_METERS = 4;

/** What the ground ray meets: the ground and the structures, nothing else. */
export const GROUND_RAY_GROUPS = interactionGroups(COLLISION_GROUP.query, [COLLISION_GROUP.world]);

/** Only colliders that stand still are ground: none of a body that moves (the player, the car). */
function standsStill(collider: RapierCollider): boolean {
  const body = collider.parent();
  return body === null || body.isFixed();
}

/**
 * Height of the highest ground under a point, from `top` down at most `reach` meters; undefined
 * when there is none (the colliders there are not made yet).
 *
 * @param keep An extra test for the colliders that count (the walk's own filter).
 */
export function groundUnder(
  rapier: Rapier,
  world: RapierWorld,
  x: number,
  z: number,
  top: number,
  reach: number,
  keep: (collider: RapierCollider) => boolean = () => true,
): number | undefined {
  const ray = new rapier.Ray({ x, y: top, z }, { x: 0, y: -1, z: 0 });
  const hit = world.castRay(
    ray,
    reach,
    true,
    undefined,
    GROUND_RAY_GROUPS,
    undefined,
    undefined,
    (collider) => standsStill(collider) && keep(collider),
  );
  return hit === null ? undefined : top - hit.timeOfImpact;
}

/**
 * Where a player put down at a point without a height stands: on the highest ground up to
 * `SPAWN_RISE_METERS` over the terrain (a raised road, a bridge deck), else on the terrain.
 */
export function spawnHeight(
  rapier: Rapier,
  world: RapierWorld,
  x: number,
  z: number,
  terrain: number,
): number {
  const ground = groundUnder(
    rapier,
    world,
    x,
    z,
    terrain + SPAWN_RISE_METERS,
    SPAWN_RISE_METERS + 1,
  );
  return Math.max(terrain, ground ?? -Infinity);
}

/**
 * The lowest the walking player may be this step: the terrain, or the ground under it when the
 * player is at most `GROUND_LIFT_METERS` under that ground (inside a raised road or a deck, where
 * the character controller cannot push out of a surface it started under).
 *
 * @param feet The height of the player's feet after the step.
 */
export function walkFloor(
  rapier: Rapier,
  world: RapierWorld,
  x: number,
  z: number,
  feet: number,
  terrain: number,
  keep?: (collider: RapierCollider) => boolean,
): number {
  const top = feet + GROUND_LIFT_METERS;
  const ground = groundUnder(rapier, world, x, z, top, GROUND_LIFT_METERS + 1, keep);
  return Math.max(terrain, ground ?? -Infinity);
}

/** Ground at least this far over the feet cuts through the body. */
export const GROUND_CUT_METERS = 0.05;

/**
 * The ground that came to cut through a standing player: a location streamed in around a
 * player who stood on its placeholder or on the terrain under it (the approaches and the deck
 * of the Bridge Creek location rise up to 1.39 m over the road level placeholder bridge; a
 * jetty stands a few decimeters over the bank it was spawned on). The character controller
 * cannot push out of a surface it starts under, and at a location nothing else lifts the
 * player. Returns the highest fixed ground between `GROUND_CUT_METERS` over the feet and the
 * top of the body, else undefined (a deck over the player's head, or nothing new).
 *
 * @param bodyHeight The height of the player's body over its feet.
 */
export function groundThroughBody(
  rapier: Rapier,
  world: RapierWorld,
  x: number,
  z: number,
  feet: number,
  bodyHeight: number,
  keep?: (collider: RapierCollider) => boolean,
): number | undefined {
  const ground = groundUnder(rapier, world, x, z, feet + bodyHeight, bodyHeight, keep);
  return ground !== undefined && ground > feet + GROUND_CUT_METERS ? ground : undefined;
}
