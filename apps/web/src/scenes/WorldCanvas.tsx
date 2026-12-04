import { LAKE_IDS } from '@deeppull/game-data';
import { PerformanceMonitor, PerspectiveCamera } from '@react-three/drei';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import { Physics } from '@react-three/rapier';
import { Suspense, useCallback, useRef, useState } from 'react';
import { ACESFilmicToneMapping, MathUtils, Vector3, type PerspectiveCamera as Camera } from 'three';

import { initTextureSupport } from '../assets/loaders.ts';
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
import { SkyRig } from './sky/SkyRig.tsx';
import { TownArea } from './town/TownArea.tsx';
import { Region } from './world/Region.tsx';

/** The physics world steps at a fixed rate, whatever the frame rate (ADR 0003). */
const PHYSICS_STEP_SECONDS = 1 / 60;

function deviceDpr(): number {
  return typeof window === 'undefined' ? 1 : window.devicePixelRatio;
}

/**
 * Keeps the frame rate up (ADR 0003): when frames drop, drei's PerformanceMonitor reports a
 * decline, and the world lowers the pixel ratio first, then the quality preset; when frames
 * recover, it raises them back in the reverse order, never above the player's setting. After
 * too many swings it stays where it is.
 */
function AdaptiveBudget() {
  const setDpr = useThree((state) => state.setDpr);
  const step = useRef(0);
  const settled = useRef(false);

  const apply = useCallback(
    (next: RenderBudget) => {
      step.current = next.dprStep;
      setDpr(dprOf(next.dprStep, deviceDpr()));
      useWorldStore.getState().setQuality(next.quality);
    },
    [setDpr],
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
const TARGET = new Vector3();
const GOAL = new Vector3();
const LOOK = new Vector3();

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
 * A camera that shows something sensible before the rigs of Tasks 2 to 4 exist: Town from
 * above, a lake from behind its near shore, or the vehicle on the road. Later rigs take over
 * by mounting their own drei `PerspectiveCamera` with `makeDefault`; this one is the fallback
 * while none is mounted.
 */
function OverviewCamera() {
  const camera = useRef<Camera>(null);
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
      current.position.copy(GOAL);
      LOOK.copy(TARGET);
      placed.current = true;
    } else {
      current.position.x = MathUtils.damp(current.position.x, GOAL.x, CAMERA_DAMPING, delta);
      current.position.y = MathUtils.damp(current.position.y, GOAL.y, CAMERA_DAMPING, delta);
      current.position.z = MathUtils.damp(current.position.z, GOAL.z, CAMERA_DAMPING, delta);
      LOOK.x = MathUtils.damp(LOOK.x, TARGET.x, CAMERA_DAMPING, delta);
      LOOK.z = MathUtils.damp(LOOK.z, TARGET.z, CAMERA_DAMPING, delta);
    }
    current.lookAt(LOOK);
  });

  return <PerspectiveCamera ref={camera} makeDefault fov={50} near={0.5} far={1_200} />;
}

export interface WorldCanvasProps {
  /** True while another canvas is open (the lake view of the fishing panel): nothing renders. */
  readonly paused: boolean;
}

/**
 * The 3D world behind the screens (open world plan): one canvas per ADR 0003, the physics
 * world, and one slot per area. Each slot is a component in its own folder that a later task
 * replaces; this file only composes them. Loaded lazily through `WorldLayer`, so three, React
 * Three Fiber, and Rapier stay out of the landing bundle.
 *
 * | Slot | File | Task |
 * | --- | --- | --- |
 * | `Region` | `scenes/world/Region.tsx` | 1 |
 * | `VehicleRig` | `entities/vehicles/VehicleRig.tsx` | 2 |
 * | `TownArea`, `PlayerRig` | `scenes/town/TownArea.tsx`, `entities/player/PlayerRig.tsx` | 3 |
 * | `LakeArea` (one per lake) | `scenes/lake/LakeArea.tsx` | 4 |
 * | `SkyRig`, `Animals` | `scenes/sky/SkyRig.tsx`, `entities/animals/Animals.tsx` | 5 |
 * | `AudioRig` | `systems/audio/AudioRig.tsx` | 6 |
 * | `DebugProbe` | `screens/debug/DebugProbe.tsx` | 7 |
 */
export function WorldCanvas({ paused }: WorldCanvasProps) {
  // Antialiasing is fixed when the context is created: off on a device that starts at low.
  const [antialias] = useState(() => useSettingsStore.getState().quality !== 'low');
  return (
    <Canvas
      dpr={[1, DPR_STEPS[0]]}
      performance={{ min: 0.5 }}
      shadows="percentage"
      gl={{ antialias, powerPreference: 'high-performance', toneMapping: ACESFilmicToneMapping }}
      frameloop={paused ? 'never' : 'always'}
      onCreated={({ gl }) => {
        // The models carry KTX2 textures: the loaders learn the formats this renderer reads.
        initTextureSupport(gl);
      }}
    >
      <AdaptiveBudget />
      <OverviewCamera />
      <SkyRig />
      <Suspense fallback={null}>
        <Physics timeStep={PHYSICS_STEP_SECONDS} paused={paused}>
          <Region />
          <TownArea />
          {LAKE_IDS.map((lakeId) => (
            <LakeArea key={lakeId} lakeId={lakeId} />
          ))}
          <VehicleRig />
          <PlayerRig />
        </Physics>
      </Suspense>
      <Animals />
      <AudioRig />
      <DebugProbe />
    </Canvas>
  );
}
