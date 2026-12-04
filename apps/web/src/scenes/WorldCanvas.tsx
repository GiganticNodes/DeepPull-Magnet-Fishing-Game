import { LAKE_IDS } from '@deeppull/game-data';
import { Vec3, type Entity } from 'playcanvas';
import { Suspense, useCallback, useRef, useState } from 'react';

import { EngineCanvas } from '../engine/host/EngineCanvas.tsx';
import { PerformanceMonitor } from '../engine/host/PerformanceMonitor.tsx';
import { PerspectiveCamera } from '../engine/host/PerspectiveCamera.tsx';
import { useEngine, useFrame } from '../engine/host/engine-context.ts';
import { damp } from '../engine/math/scalar.ts';
import { PHYSICS_STEP_SECONDS } from '../engine/physics/fixed-step.ts';
import { Physics } from '../engine/physics/Physics.tsx';
import { Animals } from '../entities/animals/Animals.tsx';
import { PlayerRig } from '../entities/player/PlayerRig.tsx';
import { VehicleRig } from '../entities/vehicles/VehicleRig.tsx';
import { DebugProbe } from '../screens/debug/DebugProbe.tsx';
import { useSettingsStore } from '../state/settings-store.ts';
import { useWorldStore, worldChainTime } from '../state/world-store.ts';
import { AudioRig } from '../systems/audio/AudioRig.tsx';
import {
  DPR_STEPS,
  declineBudget,
  dprOf,
  inclineBudget,
  type RenderBudget,
} from '../systems/quality.ts';
import { useReducedMotion } from '../systems/use-reduced-motion.ts';
import { forwardOf, lakeSite, type Pose } from '../systems/world-layout.ts';
import { tripPose } from '../systems/world-sync.ts';
import { LakeArea } from './lake/LakeArea.tsx';
import { WORLD_COLORS } from './shared/materials.ts';
import { SkyRig } from './sky/SkyRig.tsx';
import { TownArea } from './town/TownArea.tsx';
import { Region } from './world/Region.tsx';

function deviceDpr(): number {
  return typeof window === 'undefined' ? 1 : window.devicePixelRatio;
}

/**
 * Keeps the frame rate up (ADR 0003): when frames drop, the performance monitor reports a
 * decline, and the world lowers the pixel ratio first, then the quality preset; when frames
 * recover, it raises them back in the reverse order, never above the player's setting. After
 * too many swings it stays where it is.
 */
function AdaptiveBudget() {
  const engine = useEngine();
  const step = useRef(0);
  const settled = useRef(false);

  const apply = useCallback(
    (next: RenderBudget) => {
      step.current = next.dprStep;
      engine.setPixelRatio(dprOf(next.dprStep, deviceDpr()));
      useWorldStore.getState().setQuality(next.quality);
    },
    [engine],
  );
  const current = (): RenderBudget => ({
    dprStep: step.current,
    quality: useWorldStore.getState().quality,
  });

  return (
    <PerformanceMonitor
      flipflops={3}
      onDecline={() => {
        if (!settled.current) apply(declineBudget(current(), deviceDpr()));
      }}
      onIncline={() => {
        if (!settled.current) {
          apply(inclineBudget(current(), useSettingsStore.getState().quality, deviceDpr()));
        }
      }}
      onFallback={() => {
        settled.current = true;
      }}
    />
  );
}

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
}

/**
 * The 3D world behind the screens (open world plan): one PlayCanvas application per ADR 0003
 * and ADR 0010, the physics world, and one slot per area. Each slot is a component in its own
 * folder; this file only composes them. Loaded lazily through `WorldLayer`, so PlayCanvas and
 * Rapier stay out of the landing bundle.
 *
 * The marked slots below are empty while the engine migration (ADR 0010) ports them; each
 * porter mounts its components again at its own marked place, and nowhere else in this file.
 * `Animals` draws nothing yet and needs no engine, so it stays mounted.
 *
 * | Slot | File | Porter |
 * | --- | --- | --- |
 * | `SkyRig` | `scenes/sky/SkyRig.tsx` | P1 |
 * | `Region` | `scenes/world/Region.tsx` | P1 |
 * | `TownArea` | `scenes/town/TownArea.tsx` | P2 |
 * | `LakeArea` (one per lake, `LAKE_IDS`) | `scenes/lake/LakeArea.tsx` | P2 |
 * | `PlayerRig` | `entities/player/PlayerRig.tsx` | P3 |
 * | `VehicleRig` | `entities/vehicles/VehicleRig.tsx` | P4 |
 * | `Animals` | `entities/animals/Animals.tsx` | P5 |
 * | `AudioRig` | `systems/audio/AudioRig.tsx` | P5 |
 * | `DebugProbe` | `screens/debug/DebugProbe.tsx` | P5 |
 */
export function WorldCanvas({ paused }: WorldCanvasProps) {
  // Antialiasing is fixed when the context is created: off on a device that starts at low.
  const [antialias] = useState(() => useSettingsStore.getState().quality !== 'low');
  return (
    <EngineCanvas
      paused={paused}
      antialias={antialias}
      dpr={[1, DPR_STEPS[0]]}
      toneMapping="aces"
      clearColor={WORLD_COLORS.sky}
    >
      <AdaptiveBudget />
      <OverviewCamera />

      {/* P1: SkyRig */}
      <SkyRig />

      <Suspense fallback={null}>
        <Physics timeStep={PHYSICS_STEP_SECONDS} paused={paused}>
          {/* P1: Region */}
          <Region />

          {/* P2: TownArea, then LakeArea per lake */}
          <TownArea />
          {LAKE_IDS.map((lakeId) => (
            <LakeArea key={lakeId} lakeId={lakeId} />
          ))}

          {/* P4: VehicleRig */}
          <VehicleRig />

          {/* P3: PlayerRig */}
          <PlayerRig />
        </Physics>
      </Suspense>

      <Animals />

      {/* P5: AudioRig */}
      <AudioRig />

      {/* P5: DebugProbe */}
      <DebugProbe />
    </EngineCanvas>
  );
}
