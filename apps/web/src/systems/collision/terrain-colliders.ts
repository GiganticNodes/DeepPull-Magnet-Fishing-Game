import type { RapierCollider, RapierWorld } from '../../engine/physics/rapier.ts';
import type { MountedLocation } from '../../state/location-store.ts';

/**
 * The heightfield colliders of the region's terrain, by handle, per physics world.
 *
 * The walk's filter drops the terrain where a lake location or a channel brings its own ground.
 * It runs inside the character controller's `computeColliderMovement`, which holds the collider
 * set borrowed: a filter that asks a collider anything (`shapeType()`, `isSensor()`) throws
 * "recursive use of an object", the answer is lost, and the borrow is never handed back, so the
 * world later fails to free ("attempted to take ownership of Rust value while it was borrowed").
 * The streamer therefore notes each chunk's collider here, and the filter reads only handles.
 */

const TERRAIN = new WeakMap<RapierWorld, Set<number>>();

function terrainIn(world: RapierWorld): Set<number> {
  let handles = TERRAIN.get(world);
  if (handles === undefined) {
    handles = new Set();
    TERRAIN.set(world, handles);
  }
  return handles;
}

/** Notes a heightfield collider of the terrain. */
export function noteTerrainCollider(world: RapierWorld, collider: RapierCollider): void {
  terrainIn(world).add(collider.handle);
}

/** Forgets a terrain collider about to be removed. */
export function forgetTerrainCollider(world: RapierWorld, collider: RapierCollider): void {
  TERRAIN.get(world)?.delete(collider.handle);
}

/** True for a collider of the terrain's heightfield. Makes no call into Rapier. */
export function isTerrainCollider(world: RapierWorld, collider: RapierCollider): boolean {
  return isTerrainHandle(world, collider.handle);
}

/** True for the handle of a terrain collider (for physics hooks, which see handles only). */
export function isTerrainHandle(world: RapierWorld, handle: number): boolean {
  return TERRAIN.get(world)?.has(handle) === true;
}

/** Where the walk is: the mounted location it stands in, and whether it is over a channel. */
export interface WalkFilterState {
  location: MountedLocation | undefined;
  channel: boolean;
}

/**
 * The colliders the walk meets. At a lake whose location is in the scene, and over a channel
 * (the creek, the City River beyond its area), the region's heightfield gives way to the
 * location's own ground and structures or to the channel's bed and banks. Safe inside the
 * character controller (no call into Rapier).
 */
export function walkFilter(world: RapierWorld): {
  readonly state: WalkFilterState;
  readonly keep: (collider: RapierCollider) => boolean;
} {
  const state: WalkFilterState = { location: undefined, channel: false };
  const keep = (collider: RapierCollider): boolean =>
    (state.location === undefined && !state.channel) || !isTerrainCollider(world, collider);
  return { state, keep };
}
