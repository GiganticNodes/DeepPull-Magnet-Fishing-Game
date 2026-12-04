import { use, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';

import { useEngine } from '../host/engine-context.ts';
import { useRetained } from '../host/retained.ts';
import { drawBody, rememberPose, type SyncedBody } from './body-sync.ts';
import { FixedStepAccumulator, PHYSICS_STEP_SECONDS } from './fixed-step.ts';
import { PhysicsContext, type PhysicsApi, type StepCallback } from './physics-context.ts';
import { createWorld, loadRapier, type RapierWorld } from './rapier.ts';

/**
 * Where the physics step runs among the frame callbacks: after the frame rate sampling and the
 * debug probe, before the default priority 0, so rigs and cameras read the bodies of this frame.
 */
export const PHYSICS_PRIORITY = -50;

export interface PhysicsProps {
  /** Seconds per step; the world always steps by exactly this much. */
  readonly timeStep?: number;
  /** True: no steps, and bodies are drawn where they are. */
  readonly paused?: boolean;
  /** Draw bodies between their last two steps (the default, as `@react-three/rapier`). */
  readonly interpolate?: boolean;
  readonly children?: ReactNode;
}

/**
 * The physics world of a host (`@react-three/rapier`'s `Physics`, ADR 0010): Rapier initialized
 * once per page (the component suspends until it is), one world with the settings the game
 * always used, stepped at a fixed rate from the engine's frame loop. Each step runs the callbacks
 * of `useBeforePhysicsStep`, steps, then runs those of `useAfterPhysicsStep`; after the steps of
 * a frame, the entities of `RigidBody` components are drawn, interpolated.
 *
 * The world is held with `useRetained`: a Suspense hide inside the host keeps it (and stops the
 * stepping until the content shows again), and it is freed after unmount, once the bodies and
 * colliders under it have let go.
 */
export function Physics({
  timeStep = PHYSICS_STEP_SECONDS,
  paused = false,
  interpolate = true,
  children,
}: PhysicsProps) {
  const rapier = use(loadRapier());
  const { frames } = useEngine();
  const [api, setApi] = useState<PhysicsApi | null>(null);

  // The world lives as long as this component is mounted, through Suspense hides: a descendant
  // that suspends without its own boundary hides this subtree, and freeing the world then would
  // drop every body and rebuild them in a loop (`useRetained`, ADR 0010).
  useRetained(
    () => {
      const world = createWorld(rapier);
      const state = { alive: true };
      const value: PhysicsApi = {
        world,
        rapier,
        alive: () => state.alive,
        beforeStep: new Set<{ current: StepCallback }>(),
        afterStep: new Set<{ current: StepCallback }>(),
        synced: new Set<SyncedBody>(),
      };
      return { value, state };
    },
    ({ value, state }) => {
      state.alive = false;
      value.world.free();
    },
    [rapier],
    ({ value }) => {
      setApi(value);
    },
  );

  const accumulator = useMemo(() => new FixedStepAccumulator(timeStep), [timeStep]);
  const settings = useRef({ paused, interpolate });
  useLayoutEffect(() => {
    settings.current = { paused, interpolate };
  });

  useLayoutEffect(() => {
    if (api === null) return undefined;
    const stepOnce = (world: RapierWorld): void => {
      for (const callback of api.beforeStep) callback.current(world);
      world.timestep = accumulator.timeStep;
      world.step();
      for (const callback of api.afterStep) callback.current(world);
    };
    return frames.subscribe((_, delta) => {
      if (!api.alive()) return;
      const { paused: isPaused, interpolate: smooth } = settings.current;
      if (!isPaused) {
        const steps = accumulator.advance(delta);
        for (let step = 0; step < steps; step += 1) {
          if (smooth) for (const synced of api.synced) rememberPose(synced);
          stepOnce(api.world);
        }
      }
      const alpha = accumulator.alpha(smooth, isPaused);
      for (const synced of api.synced) drawBody(synced, alpha);
    }, PHYSICS_PRIORITY);
  }, [api, frames, accumulator]);

  if (api === null) return null;
  return <PhysicsContext.Provider value={api}>{children}</PhysicsContext.Provider>;
}
