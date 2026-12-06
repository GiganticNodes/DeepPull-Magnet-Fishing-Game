/**
 * The engine layer of the game client (ADR 0010): PlayCanvas behind React components and hooks,
 * with Rapier for physics. Scenes, entities, and systems import from here; `PORTING.md` maps
 * every three.js, React Three Fiber, drei, and `@react-three/rapier` construct to its
 * replacement. Entities and components of `@playcanvas/react` (`Entity`, `Render`, `Light`,
 * `Camera`) work inside `EngineCanvas` as well.
 */

// Host: the application, the frame loop, cameras, and frame rate sampling.
export { EngineCanvas, type EngineCanvasProps, type ToneMapping } from './host/EngineCanvas.tsx';
export {
  DEFAULT_FRAME_PRIORITY,
  EngineContext,
  useActiveCamera,
  useEngine,
  useFrame,
  type Engine,
  type FrameState,
} from './host/engine-context.ts';
export { CameraStack } from './host/camera-stack.ts';
export { FrameLoop, type FrameCallback } from './host/frame-loop.ts';
export { FrameLimiter, limitFrames } from './host/frame-limiter.ts';
export {
  PerformanceSampler,
  type PerformanceEvent,
  type PerformanceSamplerOptions,
} from './host/performance-sampler.ts';
export { PerformanceMonitor, type PerformanceMonitorProps } from './host/PerformanceMonitor.tsx';
export { PerspectiveCamera, type PerspectiveCameraProps } from './host/PerspectiveCamera.tsx';
export { assignRef, clearRef, sameElements, useStableArray } from './host/refs.ts';
export { Retainer, useRetained } from './host/retained.ts';
export { WebglUnavailableError, webgl2Available } from './host/webgl-support.ts';

// Physics: Rapier, stepped at a fixed rate with interpolated poses.
export {
  FixedStepAccumulator,
  MAX_FRAME_SECONDS,
  PHYSICS_STEP_SECONDS,
} from './physics/fixed-step.ts';
export { PHYSICS_PRIORITY, Physics, type PhysicsProps } from './physics/Physics.tsx';
export {
  PhysicsContext,
  removeBodySafely,
  useAfterPhysicsStep,
  useBeforePhysicsStep,
  usePhysics,
  type PhysicsApi,
  type StepCallback,
} from './physics/physics-context.ts';
export {
  WORLD_SETTINGS,
  createWorld,
  loadRapier,
  type Rapier,
  type RapierCollider,
  type RapierColliderDesc,
  type RapierRigidBody,
  type RapierRotation,
  type RapierVector,
  type RapierWorld,
} from './physics/rapier.ts';
export {
  BodySlot,
  BodySlotContext,
  RigidBody,
  detachCollider,
  useBodySlot,
  type ColliderRecord,
  type RigidBodyProps,
  type RigidBodyType,
} from './physics/RigidBody.tsx';
export {
  BallCollider,
  CapsuleCollider,
  ConvexHullCollider,
  CuboidCollider,
  CylinderCollider,
  HeightfieldCollider,
  TrimeshCollider,
  describeCollider,
  interactionGroups,
  type ColliderOptions,
  type MassProperties,
} from './physics/colliders.tsx';
export { drawBody, rememberPose, syncedBody, type SyncedBody } from './physics/body-sync.ts';
export { forgetBody, liveColliders, setBodyEnabled } from './physics/live-collider.ts';
export {
  addContactFilter,
  keepsContact,
  stepHooks,
  type ContactPairFilter,
  type StepHooks,
} from './physics/contact-filter.ts';

// Scene: entities with three style transforms, shared meshes, and the look of the scene.
export { Group, MeshEntity, type GroupProps, type MeshEntityProps } from './scene/Group.tsx';
export { SharedMesh, resolveMesh, type MeshSource } from './scene/shared-mesh.ts';
export { meshFromArrays, type MeshArrays, type StreamData } from './scene/mesh-data.ts';
export { SharedMaterial, resolveMaterial, type MaterialSource } from './scene/shared-material.ts';
export {
  InstanceBatch,
  type InstanceBatchOptions,
  type InstancedPart,
} from './scene/instance-batch.ts';
export {
  applyPosition,
  applyRotation,
  applyScale,
  type TransformProps,
} from './scene/transform.ts';
export { aimLight, useClearColor, useFog, type LinearFog } from './scene/scene-look.ts';
export { setShadowCasting } from './scene/shadow-casting.ts';
export { createEnvironmentAtlas, releaseEnvironment, useEnvironment } from './scene/environment.ts';
export {
  DEFAULT_TEXEL_BUDGET,
  EnvironmentBaker,
  LIGHTING_SOURCE_MAX,
  nextFillCursor,
  type Prefilter,
} from './scene/environment-baker.ts';
export {
  EnvironmentRadiance,
  cubeTexelDirection,
  type EnvironmentSpec,
  type HemisphereLight,
  type Lightformer,
} from './scene/environment-radiance.ts';

// Math helpers that keep three's conventions.
export { linearColor, linearToSrgb, parseHexColor, srgbToLinear } from './math/color.ts';
export { quatFromEuler, type EulerOrder, type QuatLike } from './math/euler.ts';
export { DEG_TO_RAD, RAD_TO_DEG, clamp, damp, lerp } from './math/scalar.ts';

// Asset decoders.
export { initAssetDecoders } from './assets/decoders.ts';
export { basisTranscoderUrls, transcoderWorkers } from './assets/decoder-urls.ts';
