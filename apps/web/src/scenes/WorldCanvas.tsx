import { LAKE_IDS } from '@deeppull/game-data';
import { Vec3, type Entity } from 'playcanvas';
import { Suspense, lazy, useRef, useState } from 'react';

import { EngineCanvas } from '../engine/host/EngineCanvas.tsx';
import { PerspectiveCamera } from '../engine/host/PerspectiveCamera.tsx';
import { useFrame } from '../engine/host/engine-context.ts';
import { damp } from '../engine/math/scalar.ts';
import { PHYSICS_STEP_SECONDS } from '../engine/physics/fixed-step.ts';
import { Physics } from '../engine/physics/Physics.tsx';
import { Animals } from '../entities/animals/Animals.tsx';
import { PlayerRig } from '../entities/player/PlayerRig.tsx';
import { AmbientTraffic } from '../entities/traffic/AmbientTraffic.tsx';
import { VehicleRig } from '../entities/vehicles/VehicleRig.tsx';
import { DebugProbe } from '../screens/debug/DebugProbe.tsx';
import { MapProbe } from '../screens/map/MapProbe.tsx';
import { useMaxFps, useSettingsStore } from '../state/settings-store.ts';
import { useWorldStore, worldChainTime } from '../state/world-store.ts';
import { AudioRig } from '../systems/audio/AudioRig.tsx';
import { DPR_STEPS } from '../systems/quality.ts';
import { useReducedMotion } from '../systems/use-reduced-motion.ts';
import { forwardOf, lakeSite, type Pose } from '../systems/world-layout.ts';
import { tripPose } from '../systems/world-sync.ts';
import { FishingRig } from './fishing/FishingRig.tsx';
import { LakeArea } from './lake/LakeArea.tsx';
import { AdaptiveBudget } from './AdaptiveBudget.tsx';
import { WORLD_COLORS } from './shared/materials.ts';
import { RainSplashes } from './sky/RainSplashes.tsx';
import { SkyRig } from './sky/SkyRig.tsx';
import { TownArea } from './town/TownArea.tsx';
import { FoliageRig } from './world/FoliageRig.tsx';
import { Region } from './world/Region.tsx';
import { TravelPosts } from './world/TravelPosts.tsx';
import { WorldMounted, WorldReadiness } from './WorldReadiness.tsx';

/**
 * The development debug API (`scenes/DevDebug.tsx`, `docs/dev-debug.md`): loaded in
 * development builds only, so a production build holds none of it (`production-guard.ts`).
 */
const DevDebug = import.meta.env.DEV
  ? lazy(() => import('./DevDebug.tsx').then((module) => ({ default: module.DevDebug })))
  : undefined;

/** The physics side of the debug API (colliders, contacts, debug draw), inside `Physics`. */
const DevPhysicsProbe = import.meta.env.DEV
  ? lazy(() => import('./DevDebug.tsx').then((module) => ({ default: module.DevPhysicsProbe })))
  : undefined;

/** How the overview camera looks at a place: meters behind it and above it. */
const VIEW_OFFSETS = {
  town: { back: 80, up: 90 },
  lake: { back: 55, up: 40 },
  road: { back: 40, up: 30 },
} as const;
/** How fast the camera glides to a new view; higher is snappier. */
const CAMERA_DAMPING = 1.6;

// Scratch vectors of the overview camera: one exists, and nothing here allocates per frame.
const TARGET = new Vec3();
const GOAL = new Vec3();
const LOOK = new Vec3();
const AT = new Vec3();

/** The place the overview camera looks at now and the way it faces it. */
function viewTarget(): { readonly pose: Pose; readonly kind: keyof typeof VIEW_OFFSETS } {
  const { area, trip } = useWorldStore.getState();
  if (area === 'road') {
    return trip === undefined
      ? { pose: { x: 0, z: 0, heading: Math.PI }, kind: 'town' }
      : { pose: tripPose(trip, worldChainTime()), kind: 'road' };
  }
  if (area === 0) return { pose: { x: 0, z: 0, heading: Math.PI }, kind: 'town' };
  const site = lakeSite(area);
  return { pose: { ...site.center, heading: site.heading }, kind: 'lake' };
}

/**
 * A camera that shows something sensible while no rig has claimed the view: Town from above, a
 * lake from behind its near shore, or the vehicle on the road. Rigs take over by mounting their
 * own `PerspectiveCamera` with `makeDefault`; this one is the fallback while none is mounted.
 */
function OverviewCamera() {
  const camera = useRef<Entity | null>(null);
  const reducedMotion = useReducedMotion();
  const placed = useRef(false);

  useFrame((_, delta) => {
    const current = camera.current;
    if (current === null) return;
    const { pose, kind } = viewTarget();
    const { back, up } = VIEW_OFFSETS[kind];
    const forward = forwardOf(pose.heading);
    TARGET.set(pose.x, 0, pose.z);
    GOAL.set(pose.x - forward.x * back, up, pose.z - forward.z * back);
    if (reducedMotion || !placed.current) {
      AT.copy(GOAL);
      LOOK.copy(TARGET);
      placed.current = true;
    } else {
      AT.copy(current.getPosition());
      AT.x = damp(AT.x, GOAL.x, CAMERA_DAMPING, delta);
      AT.y = damp(AT.y, GOAL.y, CAMERA_DAMPING, delta);
      AT.z = damp(AT.z, GOAL.z, CAMERA_DAMPING, delta);
      LOOK.x = damp(LOOK.x, TARGET.x, CAMERA_DAMPING, delta);
      LOOK.z = damp(LOOK.z, TARGET.z, CAMERA_DAMPING, delta);
    }
    current.setPosition(AT);
    current.lookAt(LOOK);
  });

  return <PerspectiveCamera ref={camera} makeDefault fov={50} near={0.5} far={1_200} />;
}

export interface WorldCanvasProps {
  /** True while another canvas is open (the lake view of the fishing panel): nothing renders. */
  readonly paused: boolean;
  /** The WebGL context was lost for good: the world layer explains it (bug 149). */
  readonly onContextFailure?: (() => void) | undefined;
}

/**
 * The 3D world behind the screens (open world plan): one PlayCanvas application per ADR 0003
 * and ADR 0010, the physics world, and one slot per area. Each slot is a component in its own
 * folder; this file only composes them. Loaded lazily through `WorldLayer`, so PlayCanvas and
 * Rapier stay out of the landing bundle.
 *
 * | Slot | File |
 * | --- | --- |
 * | `SkyRig` | `scenes/sky/SkyRig.tsx` |
 * | `Region` | `scenes/world/Region.tsx` |
 * | `TownArea` | `scenes/town/TownArea.tsx` |
 * | `TravelPosts` (fast travel, ADR 0011) | `scenes/world/TravelPosts.tsx` |
 * | `LakeArea` (one per lake, `LAKE_IDS`) | `scenes/lake/LakeArea.tsx` |
 * | `VehicleRig` | `entities/vehicles/VehicleRig.tsx` |
 * | `PlayerRig` | `entities/player/PlayerRig.tsx` |
 * | `Animals` | `entities/animals/Animals.tsx` |
 * | `AudioRig` | `systems/audio/AudioRig.tsx` |
 * | `DebugProbe` | `screens/debug/DebugProbe.tsx` |
 * | `DevDebug` (development builds only) | `scenes/DevDebug.tsx` |
 * | `WorldReadiness`, `WorldMounted` | `scenes/WorldReadiness.tsx` (the loading screen's gate) |
 */
export function WorldCanvas({ paused, onContextFailure }: WorldCanvasProps) {
  // Antialiasing is fixed when the context is created: off on a device that starts at low.
  const [antialias] = useState(() => useSettingsStore.getState().quality !== 'low');
  // At most 60 frames a second by default, whatever the screen's refresh rate (Settings, Graphics).
  const maxFps = useMaxFps();
  return (
    <EngineCanvas
      paused={paused}
      antialias={antialias}
      dpr={[1, DPR_STEPS[0]]}
      toneMapping="aces"
      maxFps={maxFps}
      clearColor={WORLD_COLORS.sky}
      onContextFailure={onContextFailure}
    >
      {/* First: it starts the downloads of the start set before anything else mounts. */}
      <WorldReadiness />
      <AdaptiveBudget />
      <OverviewCamera />

      <SkyRig />

      <Suspense fallback={null}>
        <Physics timeStep={PHYSICS_STEP_SECONDS} paused={paused}>
          <Region />

          <TownArea />
          {/* The fast travel posts: their models, colliders, prompts, and arrival gate. */}
          <TravelPosts />
          {LAKE_IDS.map((lakeId) => (
            <LakeArea key={lakeId} lakeId={lakeId} />
          ))}

          <VehicleRig />

          <PlayerRig />

          {/* Fishing in the world: the aim, the magnet on its rope, and the catch. */}
          <FishingRig />

          {/* Inside the physics world: the animals find their ground with rays. */}
          <Animals />

          {/* Inside the physics world: each car is a kinematic box until it is rammed. */}
          <AmbientTraffic />

          {/* Inside the physics world: the rain's splashes find the ground with rays. */}
          <RainSplashes />

          {/* The plants bend away from the player, the vehicle, and the animals. */}
          <FoliageRig />

          {DevPhysicsProbe === undefined ? null : (
            <Suspense fallback={null}>
              <DevPhysicsProbe />
            </Suspense>
          )}

          {/* Last: mounts once nothing above it suspends, for the loading screen. */}
          <WorldMounted />
        </Physics>
      </Suspense>

      <AudioRig />

      <DebugProbe />

      <MapProbe />

      {DevDebug === undefined ? null : (
        <Suspense fallback={null}>
          <DevDebug />
        </Suspense>
      )}
    </EngineCanvas>
  );
}
