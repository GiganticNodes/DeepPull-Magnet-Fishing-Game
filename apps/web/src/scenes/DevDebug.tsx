import { Vec3, type Entity } from 'playcanvas';
import { useEffect, useRef } from 'react';

import { useEngine, useFrame } from '../engine/host/engine-context.ts';
import { PerspectiveCamera } from '../engine/host/PerspectiveCamera.tsx';
import { useAfterPhysicsStep, usePhysics } from '../engine/physics/physics-context.ts';
import { playerState } from '../entities/player/player-state.ts';
import { useWorldStore } from '../state/world-store.ts';
import { vehicleTelemetry } from '../systems/driving/telemetry.ts';
import {
  CONTACT_LOG_LIMIT,
  debugLines,
  devPhysics,
  vehicleContacts,
} from '../systems/dev-debug/collider-probe.ts';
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

/** Where the probe looks: the vehicle while the player drives, else the player. */
function probeCenter() {
  const driving = useWorldStore.getState().mode === 'driving' && vehicleTelemetry.present;
  return driving
    ? { x: vehicleTelemetry.x, y: vehicleTelemetry.y, z: vehicleTelemetry.z }
    : { x: playerState.x, y: playerState.y, z: playerState.z };
}

/**
 * The physics side of the development debug API (`systems/dev-debug/collider-probe.ts`): hands
 * the physics world to `__deepPullDebug.colliders()` and the other physics commands, draws the
 * colliders around the player or the vehicle while `showColliders` is on, and logs what the
 * vehicle touches besides the ground while `contactLog` is on. Mounted inside `Physics` by
 * `WorldCanvas`, in development builds only.
 */
export function DevPhysicsProbe() {
  const physics = usePhysics();
  const { app } = useEngine();

  useEffect(() => {
    devPhysics.current = { world: physics.world, rapier: physics.rapier };
    return () => {
      if (devPhysics.current?.world === physics.world) devPhysics.current = undefined;
    };
  }, [physics]);

  useAfterPhysicsStep((world) => {
    if (!devPhysics.logging || !vehicleTelemetry.present) return;
    const vehicle = { x: vehicleTelemetry.x, y: vehicleTelemetry.y, z: vehicleTelemetry.z };
    for (const contact of vehicleContacts(world, vehicle)) {
      if (contact.ground && contact.other.shape === 'heightfield') continue;
      devPhysics.log.push({
        ...contact,
        at: Math.round(performance.now()),
        vehicle: {
          x: Number(vehicle.x.toFixed(2)),
          y: Number(vehicle.y.toFixed(2)),
          z: Number(vehicle.z.toFixed(2)),
        },
        speed: Number(vehicleTelemetry.speed.toFixed(2)),
      });
    }
    if (devPhysics.log.length > CONTACT_LOG_LIMIT) {
      devPhysics.log.splice(0, devPhysics.log.length - CONTACT_LOG_LIMIT);
    }
  });

  useFrame(() => {
    if (devPhysics.drawRadius <= 0 || !physics.alive()) return;
    const { positions, colors } = debugLines(physics.world, probeCenter(), devPhysics.drawRadius);
    if (positions.length > 0) app.drawLineArrays(positions, colors, false);
  });

  return null;
}
