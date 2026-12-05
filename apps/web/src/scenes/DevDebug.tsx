import { Vec3, type Entity } from 'playcanvas';
import { useEffect, useRef } from 'react';

import { useEngine, useFrame } from '../engine/host/engine-context.ts';
import { PerspectiveCamera } from '../engine/host/PerspectiveCamera.tsx';
import { playerState } from '../entities/player/player-state.ts';
import { useWorldStore } from '../state/world-store.ts';
import { vehicleTelemetry } from '../systems/driving/telemetry.ts';
import { cameraPlacement } from '../systems/dev-debug/commands.ts';
import { installDebugApi } from '../systems/dev-debug/debug-api.ts';
import { useDevCamera } from '../systems/dev-debug/dev-camera.ts';

/** Runs after the game's camera rigs, so the development camera has the last word. */
const AFTER_RIGS = 100;
/** Runs before every world callback (the physics step is -50), so it claims the view first. */
const BEFORE_WORLD = -1_000;

const AT = new Vec3();
const LOOK = new Vec3();

/** Where the development camera stands now, or undefined while the game's cameras rule. */
function devPlacement() {
  const { view } = useDevCamera.getState();
  const driving = useWorldStore.getState().mode === 'driving' && vehicleTelemetry.present;
  const subject = driving
    ? {
        x: vehicleTelemetry.x,
        y: vehicleTelemetry.y,
        z: vehicleTelemetry.z,
        heading: vehicleTelemetry.heading,
      }
    : { x: playerState.x, y: playerState.y, z: playerState.z, heading: playerState.heading };
  return view.kind === 'fixed' ? view.placement : cameraPlacement(view.preset, subject);
}

/**
 * The camera of `window.__deepPullDebug.camera(...)`: while a preset other than `game` or a fixed
 * placement is asked for, it claims the view and follows the player on foot or the vehicle.
 * When a game rig claims the view after it (a mode change remounts a rig camera), it claims it
 * back on the next frame.
 */
function DevCamera() {
  const engine = useEngine();
  const camera = useRef<Entity | null>(null);
  const release = useRef<(() => void) | undefined>(undefined);

  useEffect(
    () => () => {
      release.current?.();
      release.current = undefined;
    },
    [],
  );

  // Which camera renders is settled before the world's callbacks run: the water asks the cameras
  // that render this frame for the scene's maps (`WaterRig`), and a claim made after it left the
  // frame to a camera that held none (uSceneColorMap errors on every water surface).
  useFrame(() => {
    const entity = camera.current;
    if (entity === null) return;
    if (devPlacement() === undefined) {
      release.current?.();
      release.current = undefined;
      return;
    }
    if (engine.cameras.active !== entity) {
      release.current?.();
      release.current = engine.cameras.claim(entity);
    }
  }, BEFORE_WORLD);

  useFrame(() => {
    const entity = camera.current;
    if (entity === null || engine.cameras.active !== entity) return;
    const placement = devPlacement();
    if (placement === undefined) return;
    AT.set(placement.position.x, placement.position.y, placement.position.z);
    LOOK.set(placement.look.x, placement.look.y, placement.look.z);
    entity.setPosition(AT);
    entity.lookAt(LOOK);
  }, AFTER_RIGS);

  return <PerspectiveCamera ref={camera} fov={50} near={0.1} far={2_000} />;
}

/**
 * The development debug API (`systems/dev-debug/debug-api.ts`) and its camera, inside the world
 * canvas. `WorldCanvas` loads this module only in development builds, so production builds hold
 * none of it.
 */
export function DevDebug() {
  const { app } = useEngine();
  useEffect(() => installDebugApi(app), [app]);
  return <DevCamera />;
}
