import { createContext, useContext, useLayoutEffect, useRef } from 'react';

import type { Rapier, RapierRigidBody, RapierWorld } from './rapier.ts';
import type { SyncedBody } from './body-sync.ts';

/** A callback around one physics step, with the world about to step or just stepped. */
export type StepCallback = (world: RapierWorld) => void;

/** The physics world of a host (`@react-three/rapier`'s `useRapier` value, reduced). */
export interface PhysicsApi {
  readonly world: RapierWorld;
  readonly rapier: Rapier;
  /** False once the world is freed: cleanups must not touch it any more. */
  readonly alive: () => boolean;
  /** Called before every step, in the order they were added. */
  readonly beforeStep: Set<{ current: StepCallback }>;
  /** Called after every step, in the order they were added. */
  readonly afterStep: Set<{ current: StepCallback }>;
  /** Bodies whose entities follow them after the steps, interpolated (`RigidBody`). */
  readonly synced: Set<SyncedBody>;
}

export const PhysicsContext = createContext<PhysicsApi | null>(null);

/**
 * The physics world and the Rapier module, for code that creates its own bodies, colliders,
 * controllers, rays, and shapes (`@react-three/rapier`'s `useRapier`). Throws outside `Physics`.
 */
export function usePhysics(): PhysicsApi {
  const physics = useContext(PhysicsContext);
  if (physics === null) throw new Error('usePhysics must be used inside Physics.');
  return physics;
}

function useStepCallback(
  set: (physics: PhysicsApi) => Set<{ current: StepCallback }>,
  callback: StepCallback,
): void {
  const physics = usePhysics();
  const holder = useRef<{ current: StepCallback }>({ current: callback });
  useLayoutEffect(() => {
    holder.current.current = callback;
  });
  useLayoutEffect(() => {
    const callbacks = set(physics);
    const entry = holder.current;
    callbacks.add(entry);
    return () => {
      callbacks.delete(entry);
    };
  }, [physics, set]);
}

const beforeOf = (physics: PhysicsApi) => physics.beforeStep;
const afterOf = (physics: PhysicsApi) => physics.afterStep;

/**
 * Runs `callback` before every fixed physics step (`@react-three/rapier`'s
 * `useBeforePhysicsStep`): the place for controllers that set kinematic targets, forces, and
 * vehicle inputs. `world.timestep` is the length of the step.
 */
export function useBeforePhysicsStep(callback: StepCallback): void {
  useStepCallback(beforeOf, callback);
}

/** Runs `callback` after every fixed physics step (`useAfterPhysicsStep`). */
export function useAfterPhysicsStep(callback: StepCallback): void {
  useStepCallback(afterOf, callback);
}

/**
 * Removes a body when the world still exists. Cleanups of a parent run before those of its
 * children, so a world may already be freed when a body's component unmounts.
 */
export function removeBodySafely(physics: PhysicsApi, body: RapierRigidBody): void {
  if (!physics.alive()) return;
  try {
    // Rapier returns null for a handle it no longer knows, whatever its types say.
    const known = physics.world.getRigidBody(body.handle) as RapierRigidBody | null;
    if (known !== null) physics.world.removeRigidBody(body);
  } catch {
    // The world went away between the check and the removal.
  }
}
