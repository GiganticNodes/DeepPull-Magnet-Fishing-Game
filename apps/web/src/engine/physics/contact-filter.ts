import type { EventQueue, PhysicsHooks } from '@dimforge/rapier3d-compat';

import type { Rapier, RapierWorld } from './rapier.ts';

/**
 * Contact pairs the solver leaves out, per world (Rapier's `filterContactPair` physics hook).
 *
 * A collider takes part only once it has `ActiveHooks.FILTER_CONTACT_PAIRS` (the caller sets it
 * on its own colliders, outside the step). The hook runs inside `world.step`, while Rapier holds
 * the collider and body sets borrowed: a filter must decide from the handles alone and never call
 * into Rapier (as the query filters of `live-collider.ts` and `terrain-colliders.ts`), or the
 * call throws and the step's borrow is never handed back.
 */

/** False drops the contacts of the pair for this step. Handles only; no call into Rapier. */
export type ContactPairFilter = (collider1: number, collider2: number) => boolean;

const FILTERS = new WeakMap<RapierWorld, Set<ContactPairFilter>>();

/** Adds a filter to the world's steps. Returns the function that takes it out. */
export function addContactFilter(world: RapierWorld, filter: ContactPairFilter): () => void {
  let filters = FILTERS.get(world);
  if (filters === undefined) {
    filters = new Set();
    FILTERS.set(world, filters);
  }
  filters.add(filter);
  return () => {
    FILTERS.get(world)?.delete(filter);
  };
}

/** True when every filter of the world keeps the pair. */
export function keepsContact(world: RapierWorld, collider1: number, collider2: number): boolean {
  const filters = FILTERS.get(world);
  if (filters === undefined) return true;
  for (const filter of filters) if (!filter(collider1, collider2)) return false;
  return true;
}

/** What `Physics` passes to every step of a world: the hooks, and the event queue they need. */
export interface StepHooks {
  readonly events: EventQueue;
  readonly hooks: PhysicsHooks;
  /** Frees the queue (the world's teardown). */
  readonly free: () => void;
}

/**
 * The physics hooks of `world`'s steps. Rapier 0.19.2's compat build runs the hooks only in a
 * step given an event queue (`stepWithEvents`): the queue drains itself and stays empty unless a
 * collider asks for events.
 */
export function stepHooks(rapier: Rapier, world: RapierWorld): StepHooks {
  const compute = rapier.SolverFlags.COMPUTE_IMPULSE;
  const events = new rapier.EventQueue(true);
  return {
    events,
    hooks: {
      filterContactPair: (collider1, collider2) =>
        keepsContact(world, collider1, collider2) ? compute : null,
      filterIntersectionPair: () => true,
    },
    free: () => {
      events.free();
    },
  };
}
