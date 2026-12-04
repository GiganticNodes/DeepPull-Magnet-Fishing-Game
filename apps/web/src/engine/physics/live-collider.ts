import type { RapierCollider, RapierRigidBody, RapierWorld } from './rapier.ts';

/**
 * Disabled bodies and the queries that must not meet them.
 *
 * Rapier 0.19.2 leaves a disabled body out of the simulation but not out of the query pipeline:
 * rays, shape tests, and the wheel rays of a vehicle controller still meet it. The player's
 * walking capsule is disabled while it drives, standing where it got in at the driver's door,
 * and the retired traffic cars wait disabled under the world. A filter predicate cannot ask the
 * collider whether it is enabled: inside `updateVehicle` the collider set is borrowed by the
 * controller, and any call into it throws ("recursive use of an object") and the predicate is
 * then ignored. So every body is disabled and enabled through `setBodyEnabled`, which keeps its
 * handle per world, and the filter reads only that list and the collider's parent (a field kept
 * on the JavaScript side, no call into the set).
 */

const DISABLED = new WeakMap<RapierWorld, Set<number>>();

function disabledIn(world: RapierWorld): Set<number> {
  let handles = DISABLED.get(world);
  if (handles === undefined) {
    handles = new Set();
    DISABLED.set(world, handles);
  }
  return handles;
}

/** Enables or disables a body, and keeps its colliders in or out of `liveColliders`. */
export function setBodyEnabled(world: RapierWorld, body: RapierRigidBody, enabled: boolean): void {
  body.setEnabled(enabled);
  if (enabled) DISABLED.get(world)?.delete(body.handle);
  else disabledIn(world).add(body.handle);
}

/** Forgets a body about to be removed from the world. */
export function forgetBody(world: RapierWorld, body: RapierRigidBody): void {
  DISABLED.get(world)?.delete(body.handle);
}

/**
 * A query filter predicate that drops the colliders of bodies disabled through
 * `setBodyEnabled`. It makes no call into Rapier, so it is safe in every query, including the
 * wheel rays of a vehicle controller.
 */
export function liveColliders(world: RapierWorld): (collider: RapierCollider) => boolean {
  const handles = disabledIn(world);
  return (collider) => {
    const body = collider.parent();
    return body === null || !handles.has(body.handle);
  };
}
