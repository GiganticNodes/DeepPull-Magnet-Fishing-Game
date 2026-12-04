import { ApplicationWithoutCanvas } from '@playcanvas/react';
import { useApp } from '@playcanvas/react/hooks';
import {
  AppBase,
  Color,
  DEVICETYPE_WEBGL2,
  Entity,
  FILLMODE_NONE,
  GAMMA_SRGB,
  LAYERID_SKYBOX,
  PROJECTION_PERSPECTIVE,
  RESOLUTION_AUTO,
  TONEMAP_ACES2,
  TONEMAP_LINEAR,
} from 'playcanvas';
import { useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';

import { initAssetDecoders } from '../assets/decoders.ts';
import { MAX_FRAME_SECONDS } from '../physics/fixed-step.ts';
import { CameraStack } from './camera-stack.ts';
import { EngineContext, type Engine, type FrameState } from './engine-context.ts';
import { FrameLoop } from './frame-loop.ts';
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
  /** The color behind everything until a scene sets its own, `#rrggbb`. */
  readonly clearColor?: string;
  readonly className?: string;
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
  const onUpdate = (delta: number): void => {
    state.camera = cameras.active;
    state.elapsed = (performance.now() - started) / 1_000;
    frames.run(state, delta);
  };
  app.on('update', onUpdate);

  const engine: Engine = {
    app,
    frames,
    cameras,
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
    dispose() {
      app.off('update', onUpdate);
      stopWatchingCameras();
      fallback.destroy();
    },
  };
}

interface EngineRuntimeProps {
  readonly canvas: HTMLCanvasElement;
  readonly paused: boolean;
  readonly options: EngineOptions;
  readonly children?: ReactNode;
}

/** Runs inside the PlayCanvas application and provides the engine once it is ready. */
function EngineRuntime({ canvas, paused, options, children }: EngineRuntimeProps) {
  const app = useApp();
  const [running, setRunning] = useState<RunningEngine | null>(null);
  // The options of the first render: a host is recreated rather than restyled.
  const initial = useRef(options);

  useLayoutEffect(() => {
    const started = startEngine(app, canvas, initial.current);
    setRunning(started);
    return () => {
      setRunning(null);
      started.dispose();
    };
  }, [app, canvas]);

  useLayoutEffect(() => {
    running?.setPaused(paused);
  }, [running, paused]);

  // The clear color may change while the host runs; the other options are fixed per host.
  useLayoutEffect(() => {
    running?.engine.setClearColor(options.clearColor);
  }, [running, options.clearColor]);

  if (running === null) return null;
  return <EngineContext.Provider value={running.engine}>{children}</EngineContext.Provider>;
}

/**
 * The 3D canvas of the game (ADR 0010): the replacement of React Three Fiber's `Canvas`. It
 * creates a PlayCanvas application on a WebGL 2 device through `@playcanvas/react`, so the
 * declarative `Entity` and component elements of that package work inside it, and adds the
 * engine layer: `useFrame` with priorities, `PerspectiveCamera makeDefault`, three's ACES tone
 * mapping and sRGB output, the device pixel ratio range, and pausing. Without WebGL 2 it throws
 * during render, so the error boundary around it shows its fallback, as before.
 */
export function EngineCanvas({
  paused = false,
  antialias = true,
  dpr = [1, 2],
  toneMapping = 'aces',
  clearColor = '#000000',
  className,
  children,
}: EngineCanvasProps) {
  if (!webgl2Available()) throw new WebglUnavailableError();
  const [canvas, setCanvas] = useState<HTMLCanvasElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [low, high] = dpr;
  const options = useMemo<EngineOptions>(
    () => ({ dpr: [low, high], toneMapping, clearColor }),
    [low, high, toneMapping, clearColor],
  );
  // Fixed per host: a change of these recreates the device, as a new WebGL context needs.
  const deviceOptions = useMemo(
    () => ({ antialias, alpha: true, powerPreference: 'high-performance' as const }),
    [antialias],
  );
  const deviceTypes = useMemo(() => [DEVICETYPE_WEBGL2], []);

  return (
    <>
      <canvas
        ref={(element) => {
          canvasRef.current = element;
          setCanvas(element);
        }}
        className={className}
        style={CANVAS_STYLE}
      />
      {canvas === null ? null : (
        <ApplicationWithoutCanvas
          canvasRef={canvasRef}
          fillMode={FILLMODE_NONE}
          resolutionMode={RESOLUTION_AUTO}
          deviceTypes={deviceTypes}
          graphicsDeviceOptions={deviceOptions}
        >
          <EngineRuntime canvas={canvas} paused={paused} options={options}>
            {children}
          </EngineRuntime>
        </ApplicationWithoutCanvas>
      )}
    </>
  );
}
