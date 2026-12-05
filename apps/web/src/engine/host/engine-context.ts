import { createContext, useContext, useLayoutEffect, useRef, useSyncExternalStore } from 'react';
import type { AppBase, Entity } from 'playcanvas';

import type { LastView } from './camera-start.ts';
import type { CameraStack } from './camera-stack.ts';
import type { FrameCallback, FrameLoop } from './frame-loop.ts';

/**
 * What a frame callback reads (the PlayCanvas side of React Three Fiber's frame state). One object
 * per host, updated in place every frame: read it inside the callback, never keep it.
 */
export interface FrameState {
  readonly app: AppBase;
  /** The camera that renders now: an entity with a camera component. */
  readonly camera: Entity;
  /** Seconds since the host started, real time (three's `clock.elapsedTime`). */
  readonly elapsed: number;
}

/** One running engine: the PlayCanvas application and the services of the host around it. */
export interface Engine {
  readonly app: AppBase;
  /** The frame callbacks of `useFrame`, run from the application's update event. */
  readonly frames: FrameLoop<FrameState>;
  /** Which camera renders. Use `PerspectiveCamera makeDefault` rather than claiming directly. */
  readonly cameras: CameraStack<Entity>;
  /** The pose the last frame was drawn from: a new camera starts there (`camera-start.ts`). */
  readonly view: LastView;
  /** The canvas the engine draws into, for pointer and keyboard handlers. */
  readonly canvas: HTMLCanvasElement;
  /**
   * Sets the device pixel ratio the canvas renders at (React Three Fiber's `setDpr`). Never above
   * the screen's own ratio.
   */
  setPixelRatio(ratio: number): void;
  /** The pixel ratio set last. */
  readonly pixelRatio: number;
  /** Applies the host's view settings (tone mapping, gamma, clear color) to a new camera. */
  styleCamera(camera: Entity): void;
  /** Sets the color behind everything (three's `scene.background`), as `#rrggbb`. */
  setClearColor(color: string): void;
}

export const EngineContext = createContext<Engine | null>(null);

/** The engine of the host this component renders in. Throws outside an `EngineCanvas`. */
export function useEngine(): Engine {
  const engine = useContext(EngineContext);
  if (engine === null) throw new Error('useEngine must be used inside an EngineCanvas.');
  return engine;
}

/** Frame callbacks of default priority run after the physics step (`PHYSICS_PRIORITY`). */
export const DEFAULT_FRAME_PRIORITY = 0;

/**
 * Runs `callback` once per frame, before the frame renders: the replacement of React Three
 * Fiber's `useFrame`. Callbacks run from the lowest `priority` to the highest; the physics world
 * steps at `PHYSICS_PRIORITY` (-50), so default callbacks see the bodies of this frame. The
 * latest `callback` is always called, so it may close over props and state without being
 * memoized. Never set React state in it (ADR 0003).
 */
export function useFrame(
  callback: FrameCallback<FrameState>,
  priority: number = DEFAULT_FRAME_PRIORITY,
): void {
  const { frames } = useEngine();
  const latest = useRef(callback);
  useLayoutEffect(() => {
    latest.current = callback;
  });
  useLayoutEffect(
    () =>
      frames.subscribe((state, delta) => {
        latest.current(state, delta);
      }, priority),
    [frames, priority],
  );
}

/**
 * The camera entity that renders now, as React state: the component renders again when another
 * camera takes over (three's `useThree((state) => state.camera)`). Frame callbacks read
 * `state.camera` instead.
 */
export function useActiveCamera(): Entity {
  const { cameras } = useEngine();
  return useSyncExternalStore(
    (listener) => cameras.subscribe(listener),
    () => cameras.active,
  );
}
