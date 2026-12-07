import { AppContext, ParentContext } from '@playcanvas/react/hooks';
import {
  AppBase,
  Application,
  Color,
  Entity,
  FILLMODE_NONE,
  GAMMA_SRGB,
  LAYERID_SKYBOX,
  Mouse,
  PROJECTION_PERSPECTIVE,
  RESOLUTION_AUTO,
  TONEMAP_ACES2,
  TONEMAP_LINEAR,
  TouchDevice,
  WebglGraphicsDevice,
} from 'playcanvas';
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';

import { initAssetDecoders } from '../assets/decoders.ts';
import { installThreeFog } from '../scene/three-fog.ts';
import { MAX_FRAME_SECONDS } from '../physics/fixed-step.ts';
import { LastView } from './camera-start.ts';
import { ContextLossWatch } from './context-loss.ts';
import { CameraStack } from './camera-stack.ts';
import { EngineContext, type Engine, type FrameState } from './engine-context.ts';
import { FrameLimiter, limitFrames } from './frame-limiter.ts';
import { FrameLoop } from './frame-loop.ts';
import { runFrame } from './run-frame.ts';
import { useRetained } from './retained.ts';
import { WebglUnavailableError, webgl2Available } from './webgl-support.ts';

/**
 * How the image is mapped to the screen. `aces` is three's `ACESFilmicToneMapping` (Stephen
 * Hill's fit with the 1 / 0.6 exposure, PlayCanvas's `TONEMAP_ACES2`), the look of the world
 * (ADR 0003, ADR 0007). `none` is React Three Fiber's `flat` canvas: no curve, exposure 1.
 */
export type ToneMapping = 'aces' | 'none';

export interface EngineCanvasProps {
  /** True while the host must not draw: no frame callbacks, no physics, no render. */
  readonly paused?: boolean;
  /** Fixed when the context is created. */
  readonly antialias?: boolean;
  /** The lowest and highest device pixel ratio (React Three Fiber's `dpr`). */
  readonly dpr?: readonly [number, number];
  readonly toneMapping?: ToneMapping;
  /**
   * The most frames a second the host draws, null for every refresh of the screen
   * (`frame-limiter.ts`). It may change while the host runs.
   */
  readonly maxFps?: number | null;
  /** The color behind everything until a scene sets its own, `#rrggbb`. */
  readonly clearColor?: string;
  readonly className?: string;
  /**
   * Called once when the WebGL context was lost and did not come back within
   * `CONTEXT_RESTORE_GRACE_MS` (`context-loss.ts`): the canvas would stay blank.
   */
  readonly onContextFailure?: (() => void) | undefined;
  readonly children?: ReactNode;
}

/** React Three Fiber's default camera, which rendered until a rig claimed the view. */
const FALLBACK_CAMERA = { fov: 75, near: 0.1, far: 1_000, z: 5 } as const;

const CANVAS_STYLE = { display: 'block', width: '100%', height: '100%' } as const;

function devicePixelRatio(): number {
  return typeof window === 'undefined' ? 1 : window.devicePixelRatio;
}

/** The pixel ratio within `dpr` for this screen, as React Three Fiber chose it. */
function clampedRatio(ratio: number, [min, max]: readonly [number, number]): number {
  return Math.min(Math.max(ratio, min), max);
}

interface EngineOptions {
  readonly dpr: readonly [number, number];
  readonly toneMapping: ToneMapping;
  readonly clearColor: string;
}

interface RunningEngine {
  readonly engine: Engine;
  setPaused(paused: boolean): void;
  setMaxFps(maxFps: number | null): void;
  dispose(): void;
}

/**
 * Starts the services of one host on a PlayCanvas application: the frame loop on the update
 * event, the camera stack with a fallback camera, the view settings, the pixel ratio, and the
 * model decoders. Returns what the context provides and how to stop it again.
 */
function startEngine(
  app: AppBase,
  canvas: HTMLCanvasElement,
  options: EngineOptions,
): RunningEngine {
  initAssetDecoders();
  // three's fog, before any material of this device compiles (`scene/three-fog.ts`).
  installThreeFog(app.graphicsDevice);
  // Long frames reach the physics world clamped to the same 0.5 s that @react-three/rapier used.
  app.maxDeltaTime = MAX_FRAME_SECONDS;
  // The background is the clear color, as in three. A skybox would otherwise show the
  // environment atlas that lights the scene (`scene/environment.ts`).
  const skybox = app.scene.layers.getLayerById(LAYERID_SKYBOX);
  if (skybox !== null) skybox.enabled = false;

  const clearColor = new Color().fromString(options.clearColor);
  const styleCamera = (camera: Entity): void => {
    const component = camera.camera;
    if (component === undefined) return;
    component.toneMapping = options.toneMapping === 'aces' ? TONEMAP_ACES2 : TONEMAP_LINEAR;
    component.gammaCorrection = GAMMA_SRGB;
    component.clearColor = clearColor;
  };

  const fallback = new Entity('fallback-camera', app);
  fallback.addComponent('camera', {
    projection: PROJECTION_PERSPECTIVE,
    fov: FALLBACK_CAMERA.fov,
    nearClip: FALLBACK_CAMERA.near,
    farClip: FALLBACK_CAMERA.far,
  });
  fallback.setPosition(0, 0, FALLBACK_CAMERA.z);
  styleCamera(fallback);
  app.root.addChild(fallback);

  // PlayCanvas renders every enabled camera: only the active one stays enabled.
  const cameras = new CameraStack<Entity>(fallback);
  let shown: Entity = fallback;
  const showActive = (): void => {
    const next = cameras.active;
    if (next === shown) return;
    if (shown.camera !== undefined) shown.camera.enabled = false;
    if (next.camera !== undefined) next.camera.enabled = true;
    shown = next;
  };
  const stopWatchingCameras = cameras.subscribe(showActive);

  let pixelRatio = clampedRatio(devicePixelRatio(), options.dpr);
  app.graphicsDevice.maxPixelRatio = pixelRatio;

  const frames = new FrameLoop<FrameState>();
  const started = performance.now();
  const state: { app: AppBase; camera: Entity; elapsed: number } = {
    app,
    camera: fallback,
    elapsed: 0,
  };
  // The pose the frame is drawn from, noted once every callback has run: a camera that takes over
  // the view starts there, never at the origin (`camera-start.ts`).
  const view = new LastView();
  view.note(fallback);
  const onUpdate = (delta: number): void => {
    state.elapsed = (performance.now() - started) / 1_000;
    runFrame({ frames, cameras, view }, state, delta);
  };
  app.on('update', onUpdate);
  // The frame rate cap sits in front of the main loop: a skipped refresh runs no update at all.
  const limiter = new FrameLimiter();
  const unlimitFrames = limitFrames(app, limiter);

  const engine: Engine = {
    app,
    frames,
    cameras,
    view,
    canvas,
    get pixelRatio() {
      return pixelRatio;
    },
    setPixelRatio(ratio: number) {
      pixelRatio = ratio;
      app.graphicsDevice.maxPixelRatio = ratio;
    },
    styleCamera,
    setClearColor(color: string) {
      clearColor.fromString(color);
      for (const component of app.root.findComponents('camera')) {
        if ('clearColor' in component) (component as { clearColor: Color }).clearColor = clearColor;
      }
    },
  };

  let paused = false;
  return {
    engine,
    setPaused(next: boolean) {
      if (next === paused) return;
      paused = next;
      if (paused) AppBase.cancelTick(app);
      else app.requestAnimationFrame();
    },
    setMaxFps(maxFps: number | null) {
      if (maxFps !== limiter.maxFps) limiter.setMaxFps(maxFps);
    },
    dispose() {
      unlimitFrames();
      app.off('update', onUpdate);
      stopWatchingCameras();
      fallback.destroy();
    },
  };
}

/**
 * The WebGL context settings of every host: those `@playcanvas/react` 0.11.7 used, with the
 * device of the game's choice.
 */
function deviceOptions(antialias: boolean) {
  return {
    alpha: true,
    depth: true,
    stencil: true,
    antialias,
    premultipliedAlpha: true,
    preserveDrawingBuffer: false,
    powerPreference: 'high-performance' as const,
    failIfMajorPerformanceCaveat: false,
    desynchronized: false,
    xrCompatible: false,
  };
}

/**
 * Creates the PlayCanvas application of a host on a WebGL 2 device, as `@playcanvas/react`'s
 * `ApplicationWithoutCanvas` did (mouse and touch input, the canvas sized by the page), and
 * starts the engine services on it.
 */
function createHost(canvas: HTMLCanvasElement, antialias: boolean, options: EngineOptions) {
  const device = new WebglGraphicsDevice(canvas, deviceOptions(antialias));
  const app = new Application(canvas, {
    mouse: new Mouse(canvas),
    touch: new TouchDevice(canvas),
    graphicsDevice: device,
  });
  app.setCanvasFillMode(FILLMODE_NONE);
  app.setCanvasResolution(RESOLUTION_AUTO);
  app.start();
  return { app, running: startEngine(app, canvas, options) };
}

type Host = ReturnType<typeof createHost>;

function destroyHost({ app, running }: Host): void {
  running.dispose();
  app.destroy();
}

interface EngineHostProps {
  readonly canvas: HTMLCanvasElement;
  readonly antialias: boolean;
  readonly paused: boolean;
  readonly maxFps: number | null;
  readonly options: EngineOptions;
  readonly onContextFailure?: (() => void) | undefined;
  readonly children?: ReactNode;
}

/**
 * Owns the application of a host and provides it, with the engine, to the scene. It replaces
 * `@playcanvas/react`'s `ApplicationWithoutCanvas`, which destroys the application in a layout
 * cleanup: React runs those when a Suspense boundary above hides the canvas (the application
 * was destroyed and built again in a loop) and, on unmount, before the cleanups of the scene
 * inside, which then found `app.scene` and `app.root` gone. Here the application survives a
 * hide (its frames stop while hidden) and is destroyed after every cleanup of the scene has run
 * (`useRetained`). `useApp` and `useParent` of `@playcanvas/react` keep working inside.
 */
function EngineHost({
  canvas,
  antialias,
  paused,
  maxFps,
  options,
  onContextFailure,
  children,
}: EngineHostProps) {
  const [host, setHost] = useState<Host | null>(null);
  // The options of the first render: a host is recreated rather than restyled.
  const initial = useRef(options);
  useRetained(
    () => createHost(canvas, antialias, initial.current),
    destroyHost,
    [canvas, antialias],
    setHost,
  );

  // Hidden by a Suspense boundary above, or paused: no frames.
  useLayoutEffect(() => {
    if (host === null) return undefined;
    host.running.setPaused(paused);
    return () => {
      host.running.setPaused(true);
    };
  }, [host, paused]);

  // The frame rate cap follows the prop while the host runs.
  useLayoutEffect(() => {
    host?.running.setMaxFps(maxFps);
  }, [host, maxFps]);

  // A context that is lost and does not come back is reported, never left as a blank canvas.
  const contextFailure = useRef(onContextFailure);
  useEffect(() => {
    contextFailure.current = onContextFailure;
  }, [onContextFailure]);
  useEffect(() => {
    if (host === null) return undefined;
    const device = host.app.graphicsDevice;
    const watch = new ContextLossWatch(() => {
      console.error('Deep Pull: the 3D view lost its WebGL context and it did not come back.');
      contextFailure.current?.();
    });
    const lost = device.on('devicelost', () => {
      watch.lost();
    });
    const restored = device.on('devicerestored', () => {
      watch.restored();
    });
    return () => {
      lost.off();
      restored.off();
      watch.dispose();
    };
  }, [host]);

  // The clear color may change while the host runs; the other options are fixed per host.
  useLayoutEffect(() => {
    host?.running.engine.setClearColor(options.clearColor);
  }, [host, options.clearColor]);

  if (host === null) return null;
  return (
    <AppContext.Provider value={host.app}>
      <ParentContext.Provider value={host.app.root}>
        <EngineContext.Provider value={host.running.engine}>{children}</EngineContext.Provider>
      </ParentContext.Provider>
    </AppContext.Provider>
  );
}

/**
 * The 3D canvas of the game (ADR 0010): the replacement of React Three Fiber's `Canvas`. It
 * creates a PlayCanvas application on a WebGL 2 device (`EngineHost`) and provides the contexts
 * of `@playcanvas/react`, so the declarative `Entity` and component elements of that package
 * work inside it. The application survives Suspense hides and is destroyed on unmount. It adds the
 * engine layer: `useFrame` with priorities, `PerspectiveCamera makeDefault`, three's ACES tone
 * mapping and sRGB output, the device pixel ratio range, and pausing. Without WebGL 2 it throws
 * during render, so the error boundary around it shows its fallback, as before.
 */
export function EngineCanvas({
  paused = false,
  antialias = true,
  dpr = [1, 2],
  toneMapping = 'aces',
  maxFps = null,
  clearColor = '#000000',
  className,
  onContextFailure,
  children,
}: EngineCanvasProps) {
  if (!webgl2Available()) throw new WebglUnavailableError();
  const [canvas, setCanvas] = useState<HTMLCanvasElement | null>(null);
  const [low, high] = dpr;
  const options = useMemo<EngineOptions>(
    () => ({ dpr: [low, high], toneMapping, clearColor }),
    [low, high, toneMapping, clearColor],
  );

  return (
    <>
      <canvas ref={setCanvas} className={className} style={CANVAS_STYLE} />
      {canvas === null ? null : (
        <EngineHost
          canvas={canvas}
          antialias={antialias}
          paused={paused}
          maxFps={maxFps}
          options={options}
          onContextFailure={onContextFailure}
        >
          {children}
        </EngineHost>
      )}
    </>
  );
}
