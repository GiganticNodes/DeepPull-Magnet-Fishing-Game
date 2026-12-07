import { Vec3, type Entity } from 'playcanvas';
import { useEffect, useMemo, useRef } from 'react';

import type { LocationId } from '@deeppull/game-data';

import { useEngine, useFrame } from '../../engine/host/engine-context.ts';
import { PerspectiveCamera } from '../../engine/host/PerspectiveCamera.tsx';
import { clamp, damp } from '../../engine/math/scalar.ts';
import { CapsuleCollider } from '../../engine/physics/colliders.tsx';
import { snapSyncedBody } from '../../engine/physics/body-sync.ts';
import { setBodyEnabled } from '../../engine/physics/live-collider.ts';
import {
  useBeforePhysicsStep,
  usePhysics,
  type PhysicsApi,
} from '../../engine/physics/physics-context.ts';
import type { RapierCollider, RapierRigidBody } from '../../engine/physics/rapier.ts';
import { RigidBody } from '../../engine/physics/RigidBody.tsx';
import { Group } from '../../engine/scene/Group.tsx';
import { pushThroughAnimals } from '../animals/animal-bodies.ts';
import { noteClosedEdge } from '../../state/edge-hint-store.ts';
import { mountedLocationOf, type MountedLocation } from '../../state/location-store.ts';
import { useWorldStore } from '../../state/world-store.ts';
import { fishingLive, useFishingStore } from '../../systems/fishing/fishing-store.ts';
import { trackDrag } from '../../systems/input/drag.ts';
import { isHeld, readMove, type MoveAxes } from '../../systems/input/input.ts';
import { LEAVE_TALK_METERS, useConversationStore } from '../../systems/interaction/conversation.ts';
import {
  pickInteractable,
  registeredInteractables,
  useInteractionStore,
} from '../../systems/interaction/registry.ts';
import { canWalkUp } from '../../systems/interaction/use-interaction.ts';
import { STEP_METERS, isDryFooting, slideStep } from '../../systems/locations/location-data.ts';
import { CAMERA_RAY_GROUPS } from '../../systems/collision/collision-groups.ts';
import { cameraOverGround } from '../../systems/collision/camera-floor.ts';
import { walkFilter } from '../../systems/collision/terrain-colliders.ts';
import { walkStep } from '../../systems/player/walk-bounds.ts';
import { walkGroundAt } from '../../systems/player/walk-location.ts';
import {
  createFirmGround,
  noteFirmGround,
  walkRescue,
  type FirmGround,
} from '../../systems/player/walk-rescue.ts';
import {
  groundThroughBody,
  groundUnder,
  spawnHeight,
  walkFloor,
} from '../../systems/player/walk-ground.ts';
import { exitCameraHandoff, takeCameraHandoff } from '../../systems/driving/boarding.ts';
import { ON_FOOT_CAMERA } from '../../systems/driving/exit-camera.ts';
import { HandedLook } from '../../systems/driving/exit-look.ts';
import { foliageWalkFactor } from '../../systems/foliage/foliage-slow.ts';
import { useReducedMotion } from '../../systems/use-reduced-motion.ts';
import { forwardOf, headingOf, terrainHeight, type Place } from '../../systems/world-layout.ts';
import {
  CAPSULE_CENTER,
  CAPSULE_HALF_HEIGHT,
  CAPSULE_RADIUS,
  GRAVITY,
  TURN_SPEED,
  WALK_SPEED,
  approachVelocity,
  rightOf,
  spawnPose,
  turnToward,
  walkVelocity,
  wrapAngle,
} from './on-foot.ts';
import { nextPace, RUN_SPEED } from './pace.ts';
import { traceCamera } from './camera-trace.ts';
import { PlayerFigure } from './PlayerFigure.tsx';
import { PlayerModel } from './PlayerModel.tsx';
import {
  playerState,
  requestSpawn,
  takeSpawnRequest,
  takeStandAgain,
  type SpawnPose,
} from './player-state.ts';
import { inWorld, recoveryPose, saneSpawn } from '../../systems/player/position-guard.ts';
import { channelGround } from '../../systems/locations/water-surface.ts';
import { isSwimming, playerWater, waterTopSpeed } from '../../systems/player/water-state.ts';
import { noteSwimBlocked } from '../../state/swim-hint-store.ts';
import { useLocationStore } from '../../state/location-store.ts';
import { onAction } from '../../systems/input/input.ts';
import { SwimEffects } from './SwimEffects.tsx';
import { SwimStep } from './swim-step.ts';
import { GroundSpeed } from '../../systems/player/ground-speed.ts';
import { CameraHeight } from '../../systems/player/camera-height.ts';
import { WALK_OFFSET_METERS, WalkMover } from '../../systems/player/walk-move.ts';
import { airVelocity } from '../../systems/player/jump.ts';
import { JumpStep } from './jump-step.ts';

/**
 * The third person camera: meters behind the player, its pitch, and its height of aim (shared
 * with the chase camera, which turns into this view while the player gets out).
 */
const CAMERA_DISTANCE = ON_FOOT_CAMERA.distance;
const CAMERA_PITCH = ON_FOOT_CAMERA.pitch;
const CAMERA_PITCH_RANGE = [0.08, 0.95] as const;
const AIM_HEIGHT = ON_FOOT_CAMERA.aimHeight;
/** Over the shoulder at a counter: closer, beside the player, aimed past the character. */
const COUNTER_DISTANCE = 3.4;
const COUNTER_SIDE = 1.1;
/** Fishing: the camera behind the right shoulder, looking out along the aim at the water. */
const FISHING_DISTANCE = 3.6;
const FISHING_SIDE = 0.75;
const FISHING_PITCH = 0.3;
const FISHING_LOOK_AHEAD = 3.5;
const FISHING_LOOK_DOWN = 0.9;
/** How fast the fishing camera turns with the aim, per second. */
const FISHING_TURN_RATE = 4;
/** How fast the camera follows; higher is snappier. */
const CAMERA_DAMPING = 6;
/** How fast the camera swings behind a player walking forward, in radians per second. */
const FOLLOW_RATE = 1.6;
/**
 * The camera over a swimmer: aimed this far above the water (at the head, without the bob),
 * pitched no steeper than this, this share of the distance away, and never lower than this
 * over the surface.
 */
const SWIM_AIM_ABOVE = 0.1;
const SWIM_PITCH = 0.24;
const SWIM_DISTANCE_SHARE = 0.85;
const SWIM_CAMERA_ABOVE = 0.45;
/** After a drag, the camera leaves the view alone this long, in milliseconds. */
const DRAG_HOLD_MS = 2_500;
/** Radians per pixel of a drag on the world. */
const DRAG_YAW = 0.006;
const DRAG_PITCH = 0.004;
/** The on foot camera stays this far over the ground under it, in meters. */
const CAMERA_GROUND_CLEARANCE = 0.4;
/** The camera's ground ray starts this far over the camera and reaches this far down. */
const CAMERA_GROUND_RISE = 0.5;
const CAMERA_GROUND_REACH = 30;
/** The camera keeps this far in front of whatever the ray from the player hits. */
const CAMERA_CLEARANCE = 0.3;
/** The narrowest tread the walk steps onto, in meters. */
const AUTOSTEP_MIN_WIDTH = 0.15;
/** Falls never get faster than this, in meters per second. */
const TERMINAL_SPEED = 30;
/** At a location the floor of last resort lies this far below its water. */
const LOCATION_FLOOR_DEPTH = 10;
/** The footing ray starts this far above the feet and reaches this far below them. */
const FOOTING_RISE = 1;
const FOOTING_REACH = 4;
/**
 * A player found in the water looks for dry land with rays from this high above the water down
 * this far: from above the highest deck to below the deepest bed of the locations.
 */
const RESCUE_RISE = 8;
const RESCUE_REACH = 20;

const STILL: MoveAxes = { x: 0, y: 0 };

/** The locations in the scene now, for the water and the channels. */
const loadedNow = () => useLocationStore.getState().loaded;
/** Physics steps after a location mounts before its ground is checked against the body. */
const RESEAT_STEPS = 2;

// Scratch values of the frame loop and the physics step: one player exists, so one set of each.
const DESIRED = { x: 0, y: 0, z: 0 };
const NEXT = { x: 0, y: 0, z: 0 };
const TURN = { x: 0, y: 0, z: 0, w: 1 };
const AIM = new Vec3();
const GOAL = new Vec3();
const LOOK = new Vec3();
const VIEW = new Vec3();
const HANDED = new Vec3();
const HANDED_LOOK = new Vec3();
/** The look handed over by the chase camera after getting out, eased away (`exit-look.ts`). */
const HANDED_AIM = new HandedLook();
/** The feet height the camera follows, smoothed (bug 53). */
const AIM_FEET = new CameraHeight();

/** The rotation about the up axis by `heading` radians (three's `setFromAxisAngle` on +Y). */
function turnTo(heading: number): typeof TURN {
  TURN.x = 0;
  TURN.y = Math.sin(heading / 2);
  TURN.z = 0;
  TURN.w = Math.cos(heading / 2);
  return TURN;
}

/**
 * Where the figure's feet are drawn this frame: the world position of its group under the body's
 * entity, which the physics world places between the last two steps before the scene's frame
 * callbacks run. The stepped pose until the group exists.
 */
function drawnFeet(
  group: Entity | null,
  stepped: { readonly x: number; readonly y: number; readonly z: number },
): { readonly x: number; readonly y: number; readonly z: number } {
  return group === null ? stepped : group.getPosition();
}

/** What the rig remembers between steps and frames, on a ref: never React state. */
interface Motion {
  heading: number;
  yaw: number;
  pitch: number;
  fallSpeed: number;
  /** The ground velocity now, which speeds up and slows down toward the input's. */
  velocity: Place;
  /** The top ground speed now, from the walk to the run (`pace.ts`). */
  pace: number;
  draggedAt: number;
  cameraPlaced: boolean;
  /** True until the player is placed at the spawn of the area it just stood up in. */
  spawnPending: boolean;
  /** While the fishing panel is open the angler stands at the stance; where it stood before. */
  holding: { readonly from: { x: number; y: number; z: number } } | undefined;
  /**
   * Physics steps until the player is checked for ground that streamed in through its body (a
   * location mounted around it, `groundThroughBody`); 0 when no check is due.
   */
  reseat: number;
  /** The last dry footing the player stood on, where a missing ground sends it back to. */
  firm: FirmGround;
}

/**
 * Puts the player on its feet at the spot the driving system asked for, or at the area's spawn.
 */
function standUp(
  { world, synced }: PhysicsApi,
  rigid: RapierRigidBody,
  area: LocationId,
  state: Motion,
  ground: (x: number, z: number) => number,
): void {
  // A request that went bad (NaN, off the land) gives way to the area's spawn (bug 149).
  const pose: SpawnPose = saneSpawn(takeSpawnRequest(), spawnPose(area));
  // On the surface the asker found, else the highest ground there (a raised road, a bridge
  // deck stands over the terrain), else the terrain.
  const feet = { x: pose.x, y: pose.y ?? ground(pose.x, pose.z), z: pose.z };
  setBodyEnabled(world, rigid, true);
  rigid.setTranslation(feet, true);
  rigid.setNextKinematicTranslation(feet);
  rigid.setRotation(turnTo(pose.heading), true);
  // Drawn there from this frame on, not slid over from where the body waited while the player
  // drove (the camera aims at the drawn figure).
  snapSyncedBody(synced, rigid);
  state.heading = pose.heading;
  state.yaw = pose.heading;
  state.fallSpeed = 0;
  state.velocity = { x: 0, z: 0 };
  state.pace = WALK_SPEED;
  state.cameraPlaced = false;
  HANDED_AIM.clear();
  state.spawnPending = false;
  state.holding = undefined;
  // A location that mounted before the stand up may not have been met by the ground query yet:
  // check its ground against the body once the step after next sees it.
  state.reseat = RESEAT_STEPS;
  state.firm.known = false;
}

/**
 * True when the body stands at a real place of the world. When it does not (NaN, infinity, off
 * the land, under the world), the player is asked to stand up again at the nearest safe spawn:
 * the last firm ground, else the area's spawn (bug 149, `position-guard.ts`).
 */
function keepInWorld(rigid: RapierRigidBody, area: LocationId, state: Motion): boolean {
  // A stand up already asked for places the body anew (a pending spawn request stays its own).
  if (state.spawnPending || inWorld(rigid.translation())) return true;
  requestSpawn(recoveryPose(state.firm, state.heading, spawnPose(area)));
  state.spawnPending = true;
  return false;
}

/**
 * The player on foot (open world plan ruling 4), in Town and at every lake: a capsule moved by
 * Rapier's kinematic character controller with the movement axes of the input core, the
 * animated player model (the placeholder figure until it loads), and a third person camera that owns the view while the player walks. It
 * picks what the player faces for the interaction prompt, and over a counter the camera looks
 * past the player's shoulder at the character. Dragging on the world turns the view.
 */
export function PlayerRig() {
  const mode = useWorldStore((state) => state.mode);
  const area = useWorldStore((state) => state.area);
  const focus = useWorldStore((state) => state.focus);
  const onFoot = mode === 'onFoot' && area !== 'road';
  // Fishing keeps the camera: it looks over the angler's shoulder along the aim.
  const ownsCamera = onFoot;
  const fishing = focus === 'fishing';

  const physicsApi = usePhysics();
  const { world, rapier } = physicsApi;
  /** Where a player put down without a height stands (`walk-ground.ts`). */
  const groundAt = (x: number, z: number) => spawnHeight(rapier, world, x, z, terrainHeight(x, z));
  const { canvas } = useEngine();
  const reducedMotion = useReducedMotion();
  const body = useRef<RapierRigidBody>(null);
  const collider = useRef<RapierCollider>(null);
  const camera = useRef<Entity>(null);
  /** The figure's group: it sits where the physics world draws the body this frame. */
  const figure = useRef<Entity>(null);
  const motion = useRef<Motion>({
    heading: 0,
    yaw: 0,
    pitch: CAMERA_PITCH,
    fallSpeed: 0,
    velocity: { x: 0, z: 0 },
    pace: WALK_SPEED,
    draggedAt: -Infinity,
    cameraPlaced: false,
    spawnPending: true,
    holding: undefined,
    reseat: 0,
    firm: createFirmGround(),
  });
  const ray = useMemo(() => new rapier.Ray({ x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 1 }), [rapier]);
  const footing = useMemo(
    () => new rapier.Ray({ x: 0, y: 0, z: 0 }, { x: 0, y: -1, z: 0 }),
    [rapier],
  );
  /**
   * The colliders the walk meets (`walkFilter`): at a lake whose location is in the scene, or
   * over a channel (`channelGround`), the region's heightfield gives way to their own ground.
   */
  const filter = useMemo(() => walkFilter(world), [world]);
  /** The player in the water: wading depths, swimming, and climbing out (`swim-step.ts`). */
  const swim = useMemo(() => new SwimStep(world, rapier), [world, rapier]);
  /** The walk's step through the character controller, kinematic solids held off (bug 39). */
  const mover = useMemo(() => new WalkMover(world), [world]);
  /** The ground speed the body really covers, for the gait (`ground-speed.ts`). */
  const groundSpeed = useMemo(() => new GroundSpeed(), []);
  /** The jump on Space, and Space's climb out of the water (bug 58, `jump-step.ts`). */
  const leap = useMemo(() => new JumpStep(), []);
  useEffect(() => leap.listen(), [leap]);

  /** Height of the location's surface under a point, from `top` down; undefined over nothing. */
  const surfaceUnder = (
    location: MountedLocation,
    x: number,
    top: number,
    z: number,
    reach = FOOTING_REACH + FOOTING_RISE,
  ) => {
    footing.origin.x = x;
    footing.origin.y = top;
    footing.origin.z = z;
    const hit = world.castRay(
      footing,
      reach,
      true,
      undefined,
      undefined,
      undefined,
      undefined,
      (candidate) => location.colliders.has(candidate.handle),
    );
    return hit === null ? undefined : top - hit.timeOfImpact;
  };

  // Created and removed in one effect: a memoized controller would outlive the cleanup that
  // frees it when an effect runs twice (React strict mode, a remount), and the next frame
  // would call into freed memory.
  const controller = useRef<ReturnType<typeof world.createCharacterController> | undefined>(
    undefined,
  );
  useEffect(() => {
    const created = world.createCharacterController(WALK_OFFSET_METERS);
    // Steps up a stair, a slab, or a kerb as high as `STEP_METERS` onto a tread as narrow as
    // AUTOSTEP_MIN_WIDTH (the town's terraces measure treads to a tenth of a meter).
    created.enableAutostep(STEP_METERS, AUTOSTEP_MIN_WIDTH, false);
    created.enableSnapToGround(0.4);
    created.setMaxSlopeClimbAngle((50 * Math.PI) / 180);
    created.setSlideEnabled(true);
    controller.current = created;
    return () => {
      controller.current = undefined;
      world.removeCharacterController(created);
    };
  }, [world]);

  // A location that mounts joins the scene queries at the next step: the step after it, the
  // player is checked for its ground cutting through the body.
  useEffect(
    () =>
      useLocationStore.subscribe((now, before) => {
        if (Object.keys(now.loaded).some((slug) => !(slug in before.loaded))) {
          motion.current.reseat = RESEAT_STEPS;
        }
      }),
    [],
  );

  // While the player drives, the walking body leaves the physics world, so the vehicle and the
  // camera rays never meet an invisible capsule.
  useEffect(() => {
    if (body.current !== null) setBodyEnabled(world, body.current, onFoot);
  }, [world, onFoot]);

  // Standing up in an area, or leaving the ground to the vehicle. The body may not exist yet on
  // the first render, so the frame loop places the player once it does.
  useEffect(() => {
    playerState.onFoot = onFoot;
    useConversationStore.getState().endTalk();
    motion.current.spawnPending = onFoot;
    swim.reset();
    if (!onFoot) {
      useInteractionStore.getState().setFocused(undefined);
      useInteractionStore.getState().setBoardable(undefined);
      playerState.speed = 0;
      if (body.current !== null) setBodyEnabled(world, body.current, false);
    }
  }, [world, onFoot, area, swim]);

  /** Stands the player up again where it walks (`requestStandAgain`, the debug jump). */
  const standAgain = (state: Motion) => {
    useConversationStore.getState().endTalk();
    swim.reset();
    state.spawnPending = true;
  };

  // Using what the player faces, or getting in the vehicle, needs dry land: a swimmer who tries
  // gets a short hint.
  useEffect(() => {
    const blocked = () => {
      if (playerState.onFoot && isSwimming() && !swim.canClimb && canWalkUp()) {
        noteSwimBlocked('interact');
      }
    };
    const stopInteract = onAction('interact', blocked);
    const stopVehicle = onAction('vehicle', blocked);
    return () => {
      stopInteract();
      stopVehicle();
    };
  }, [swim]);

  // Dragging on the world turns the view around the player. The drag ends on any lost release
  // (`trackDrag`), so the camera never keeps turning by itself.
  useEffect(() => {
    // While fishing the pointer aims the throw instead (`FishingRig`).
    if (!ownsCamera || fishing) return;
    return trackDrag(canvas, {
      move: (dx, dy) => {
        const state = motion.current;
        state.yaw = wrapAngle(state.yaw - dx * DRAG_YAW);
        state.pitch = clamp(
          state.pitch + dy * DRAG_PITCH,
          CAMERA_PITCH_RANGE[0],
          CAMERA_PITCH_RANGE[1],
        );
        state.draggedAt = performance.now();
      },
    });
  }, [canvas, ownsCamera, fishing]);

  // Walking, at the fixed rate of the physics world.
  useBeforePhysicsStep((physics) => {
    const rigid = body.current;
    const capsule = collider.current;
    const kcc = controller.current;
    const { mode: nowMode, area: nowArea } = useWorldStore.getState();
    if (rigid === null || capsule === null || kcc === undefined) return;
    if (nowMode !== 'onFoot' || nowArea === 'road') return;
    const dt = physics.timestep;
    const state = motion.current;
    if (takeStandAgain()) standAgain(state);
    keepInWorld(rigid, nowArea, state);
    if (state.spawnPending) {
      standUp(physicsApi, rigid, nowArea, state, groundAt);
      groundSpeed.reset();
      mover.reset();
      leap.reset();
      kcc.enableSnapToGround(0.4);
      return;
    }
    // Space: the climb out of the water, a swim stroke, or a jump (`space-key.ts`).
    leap.takePress(
      swim.canClimb,
      () => {
        swim.climbPrompt.onInteract();
      },
      () => {
        swim.stroke();
      },
    );
    const mounted = mountedLocationOf(nowArea);
    const from = rigid.translation();
    groundSpeed.note(from.x, from.z, dt);
    // A mounted location's ground holds the walk inside its disc, whether or not the chain puts
    // the player there; past it a channel's or the region's terrain does (`walk-location.ts`).
    const walkGround = walkGroundAt(loadedNow(), from, nowArea);
    const location = walkGround.location;

    // Fishing: the angler stands where it fishes from (the shore it stood at, or the stance of
    // the location on its deck or ground), facing the grid; afterwards a player who was lifted
    // onto a high deck steps back down.
    const stance = mounted?.stance;
    const fishFrom = useFishingStore.getState().stance ?? stance;
    if (useWorldStore.getState().focus === 'fishing' && mounted !== undefined && fishFrom) {
      state.holding ??= { from: { x: from.x, y: from.y, z: from.z } };
      NEXT.x = fishFrom.x;
      NEXT.z = fishFrom.z;
      NEXT.y =
        surfaceUnder(mounted, fishFrom.x, fishFrom.y + FOOTING_RISE, fishFrom.z) ?? fishFrom.y;
      rigid.setNextKinematicTranslation(NEXT);
      // The angler turns to the aim of the throw.
      state.heading = fishingLive.aiming ? fishingLive.heading : fishFrom.heading;
      rigid.setNextKinematicRotation(turnTo(state.heading));
      state.fallSpeed = 0;
      state.velocity = { x: 0, z: 0 };
      playerState.speed = 0;
      return;
    }
    if (state.holding !== undefined) {
      const back = state.holding.from;
      state.holding = undefined;
      if (stance !== undefined && stance.y > STEP_METERS) {
        rigid.setNextKinematicTranslation(back);
        return;
      }
    }

    // Ground that streamed in through a dry player's body (a location mounted around it): onto
    // it, as the character controller cannot push out of a surface it starts under.
    if (state.reseat > 0) {
      state.reseat -= 1;
      const through =
        state.reseat === 0 && playerWater.mode === 'dry'
          ? groundThroughBody(
              rapier,
              world,
              from.x,
              from.z,
              from.y,
              CAPSULE_CENTER * 2,
              filter.keep,
            )
          : undefined;
      if (through !== undefined) {
        NEXT.x = from.x;
        NEXT.y = through;
        NEXT.z = from.z;
        rigid.setNextKinematicTranslation(NEXT);
        state.fallSpeed = 0;
        return;
      }
    }

    const axes = canWalkUp() ? readMove() : STILL;
    state.pace = nextPace(state.pace, axes, isHeld('run'), dt);
    filter.state.location = location;
    filter.state.channel = walkGround.channel;
    // Swimming and climbing out move the body themselves; wading walks slower, by the depth.
    const swimBody = { rigid, capsule, controller: kcc, keep: filter.keep };
    if (swim.step(swimBody, state, axes, isHeld('run'), dt)) {
      leap.reset();
      return;
    }
    // The jump leaves the ground after its wind-up (`jump.ts`); a landing holds the pace back.
    const launch = leap.begin(kcc, dt, from);
    if (launch > 0) state.fallSpeed = -launch;
    // A bush, reeds, or tall grass hold the walk back a little (`foliage-slow.ts`).
    const topSpeed =
      waterTopSpeed(playerWater.mode, state.pace, WALK_SPEED, RUN_SPEED) *
      foliageWalkFactor(from.x, from.y, from.z) *
      leap.pace;
    const wanted = walkVelocity(axes, state.yaw, topSpeed);
    // In the air the feet push nothing: the body keeps its speed and barely steers.
    const velocity = leap.airborne
      ? airVelocity(state.velocity, wanted, dt)
      : approachVelocity(state.velocity, wanted, dt);
    state.velocity = velocity;
    state.fallSpeed = Math.min(state.fallSpeed + GRAVITY * dt, TERMINAL_SPEED);
    DESIRED.x = velocity.x * dt;
    DESIRED.y = -state.fallSpeed * dt;
    DESIRED.z = velocity.z * dt;
    // Animals in the way are shoved aside, slow the walk, or stop it, by their mass.
    pushThroughAnimals(from.x, from.z, DESIRED, CAPSULE_RADIUS);
    // The vehicle's ramps onto a raised forecourt are not for the walk (`WALK_GROUPS`); a parked
    // vehicle or a car of the traffic never holds the walk on the spot (`walk-move.ts`).
    const moved = mover.move(kcc, capsule, DESIRED, dt, filter.keep);
    const descent = state.fallSpeed;
    // Grounded only stops a fall: a jump rising off the ground keeps its speed up.
    if (moved.grounded && state.fallSpeed >= 0) state.fallSpeed = 0;
    // A rising head that meets a beam or a deck stops rising.
    if (state.fallSpeed < 0 && moved.y < DESIRED.y * 0.5) state.fallSpeed = 0;

    const target = { x: from.x + moved.x, z: from.z + moved.z };
    let confined: Place;
    let floor: number;
    if (location === undefined) {
      // Into the water of a lake too: the player wades and swims there (`swim-step.ts`).
      const step = walkStep(nowArea, from, target, false);
      // At the closed edge of a place the player has not traveled to, a hint says why.
      if (step.closed !== undefined) noteClosedEdge(step.closed, performance.now());
      confined = step;
      // The ground of the region: the terrain, a road, a raised road or a deck over it.
      floor = walkFloor(
        rapier,
        world,
        confined.x,
        confined.z,
        from.y + moved.y,
        channelGround(loadedNow(), confined.x, confined.z) ?? terrainHeight(confined.x, confined.z),
        filter.keep,
      );
    } else {
      // On the location's own ground, a jetty, a dock, or its lakebed under the water (the player
      // wades and swims there), but never off its ground.
      const top = from.y + FOOTING_RISE;
      const level = location.data.water.level;
      const ground = (x: number, z: number) =>
        surfaceUnder(location, x, top, z, RESCUE_REACH) !== undefined;
      if (!ground(from.x, from.z)) {
        // No ground of the location under the player (it stood where the region's placeholder
        // was and the location's ground has none): out to the nearest dry land, else back to
        // the last firm ground, the approach only as the last resort (`walk-rescue.ts`).
        const out = walkRescue(
          from,
          (x, z) =>
            isDryFooting(surfaceUnder(location, x, level + RESCUE_RISE, z, RESCUE_REACH), level),
          state.firm,
          location.approach,
        );
        NEXT.x = out.x;
        NEXT.z = out.z;
        NEXT.y =
          surfaceUnder(location, out.x, level + RESCUE_RISE, out.z, RESCUE_REACH) ??
          out.y ??
          from.y;
        rigid.setNextKinematicTranslation(NEXT);
        state.fallSpeed = 0;
        state.velocity = { x: 0, z: 0 };
        playerState.speed = 0;
        return;
      }
      confined = slideStep(
        { x: from.x, z: from.z },
        walkStep(nowArea, from, target, false),
        ground,
      );
      floor = level - LOCATION_FLOOR_DEPTH;
    }
    NEXT.x = confined.x;
    NEXT.z = confined.z;
    NEXT.y = Math.max(from.y + moved.y, floor);
    if (NEXT.y === floor) state.fallSpeed = 0;
    leap.settle(kcc, moved.grounded || NEXT.y === floor, descent, NEXT);
    noteFirmGround(state.firm, NEXT, moved.grounded && !leap.airborne, playerWater.mode === 'dry');
    rigid.setNextKinematicTranslation(NEXT);

    // Face the way of walking; standing at a character, face the character. The gait follows
    // the ground the body really covers over the last steps, so a blocked walk stands.
    const speed = groundSpeed.speedTo(NEXT.x, NEXT.z);
    const { partner } = useConversationStore.getState();
    if (Math.hypot(velocity.x, velocity.z) > 0.1) {
      state.heading = turnToward(state.heading, headingOf(velocity.x, velocity.z), TURN_SPEED * dt);
    } else if (partner !== undefined) {
      const toward = headingOf(partner.position.x - NEXT.x, partner.position.z - NEXT.z);
      state.heading = turnToward(state.heading, toward, TURN_SPEED * dt);
    }
    rigid.setNextKinematicRotation(turnTo(state.heading));
    playerState.speed = speed;
  });

  useFrame((_, delta) => {
    const rigid = body.current;
    if (rigid === null || !playerState.onFoot) return;
    const state = motion.current;
    const { area: nowArea } = useWorldStore.getState();
    if (takeStandAgain()) standAgain(state);
    if (nowArea !== 'road') keepInWorld(rigid, nowArea, state);
    // A view turned by NaN would aim the camera nowhere: it turns back behind the player.
    if (!Number.isFinite(state.yaw) || !Number.isFinite(state.pitch)) {
      state.yaw = Number.isFinite(state.heading) ? state.heading : 0;
      state.pitch = CAMERA_PITCH;
      state.cameraPlaced = false;
    }
    // Placed here too, so a paused physics world still shows the player where it stands up.
    if (state.spawnPending && nowArea !== 'road') {
      standUp(physicsApi, rigid, nowArea, state, groundAt);
    }
    const feet = rigid.translation();
    playerState.x = feet.x;
    playerState.y = feet.y;
    playerState.z = feet.z;
    playerState.heading = state.heading;

    // What the player faces now, for the prompt; and leaving a character ends the talk.
    const interaction = useInteractionStore.getState();
    // A swimmer can only climb out: the vehicle, the spots, and the characters need dry land.
    const swimming = isSwimming();
    const offered = swimming
      ? swim.canClimb
        ? swim.climbPrompt
        : undefined
      : pickInteractable(registeredInteractables(), playerState);
    interaction.setFocused(canWalkUp() ? offered : undefined);
    // The vehicle key's own target (F), picked apart from E's, so both prompts can show.
    const boardable = swimming
      ? undefined
      : pickInteractable(registeredInteractables(), playerState, 'vehicle');
    interaction.setBoardable(canWalkUp() ? boardable : undefined);
    const conversation = useConversationStore.getState();
    const partner = conversation.partner;
    if (
      partner !== undefined &&
      Math.hypot(partner.position.x - feet.x, partner.position.z - feet.z) > LEAVE_TALK_METERS
    ) {
      conversation.endTalk();
    }

    const view = camera.current;
    if (view === null) return;
    // Out of the vehicle: on from the chase camera's view, the orbit turned the way it looked.
    const handed =
      !state.cameraPlaced &&
      !reducedMotion &&
      takeCameraHandoff(performance.now() / 1_000, HANDED, HANDED_LOOK, exitCameraHandoff);
    if (handed) state.yaw = headingOf(HANDED_LOOK.x - HANDED.x, HANDED_LOOK.z - HANDED.z);
    const { focus: nowFocus } = useWorldStore.getState();
    const counter = nowFocus === 'counter' && partner !== undefined;
    // The camera follows the figure as it is drawn, interpolated between physics steps, not the
    // body's last stepped pose: the stepped pose moves in jumps of a whole step (none in some
    // frames, two in others), and a camera aimed at it shook the picture against the figure,
    // which read as a blur while turning and running.
    // A swimmer over a bed too high to float freely is drawn under its body (`swimFigureDrop`).
    figure.current?.setLocalPosition(0, -playerWater.drop, 0);
    const drawn = drawnFeet(figure.current, feet);
    // In the water the camera sits lower and closer and leaves out the bob of the float; while
    // climbing out it follows the body as the clip lifts it, not the figure's moving origin.
    const climbing = swim.climbBody();
    let base = drawn.y;
    if (climbing !== undefined) base = climbing.y;
    else if (playerWater.mode === 'swim') base = playerWater.level + SWIM_AIM_ABOVE - AIM_HEIGHT;
    // That height eased (`camera-height.ts`): small bumps under the feet never shake the view,
    // steps, stairs, falls, and going in and out of the water are followed without a jump. A
    // camera placed anew starts there.
    const feetY = state.cameraPlaced ? AIM_FEET.follow(base, delta) : AIM_FEET.snap(base);
    AIM.set(climbing?.x ?? drawn.x, feetY + AIM_HEIGHT, climbing?.z ?? drawn.z);
    const inWater = swimming && Number.isFinite(playerWater.level);
    let pitch = inWater ? Math.min(state.pitch, SWIM_PITCH) : state.pitch;
    if (nowFocus === 'fishing') pitch = FISHING_PITCH;
    let distance = inWater ? CAMERA_DISTANCE * SWIM_DISTANCE_SHARE : CAMERA_DISTANCE;
    let side = 0;
    // How far past the player the camera looks (fishing looks out over the water); the camera
    // itself is still placed from the player, so the player stays in the picture.
    let lookAhead = 0;
    let lookDown = 0;
    if (counter) {
      // Over the shoulder, looking past the player at the character.
      const toward = headingOf(partner.position.x - feet.x, partner.position.z - feet.z);
      state.yaw = wrapAngle(state.yaw + wrapAngle(toward - state.yaw) * Math.min(1, delta * 3));
      distance = COUNTER_DISTANCE;
      side = COUNTER_SIDE;
      AIM.x = (drawn.x + partner.position.x) / 2;
      AIM.z = (drawn.z + partner.position.z) / 2;
    } else if (nowFocus === 'fishing') {
      // Over the right shoulder, out along the aim and down at the water, turning with it.
      const gap = wrapAngle(state.heading - state.yaw);
      state.yaw = wrapAngle(state.yaw + gap * Math.min(1, delta * FISHING_TURN_RATE));
      distance = FISHING_DISTANCE;
      side = FISHING_SIDE;
      lookAhead = FISHING_LOOK_AHEAD;
      lookDown = FISHING_LOOK_DOWN;
    } else if (performance.now() - state.draggedAt > DRAG_HOLD_MS && playerState.speed > 0.5) {
      // Swing behind a player who walks, unless the player walks toward the camera.
      const gap = wrapAngle(state.heading - state.yaw);
      if (Math.abs(gap) < Math.PI * 0.6) {
        state.yaw = wrapAngle(state.yaw + clamp(gap, -1, 1) * FOLLOW_RATE * delta);
      }
    }
    const forward = forwardOf(state.yaw);
    const right = rightOf(state.yaw);
    const back = Math.cos(pitch) * distance;
    GOAL.set(
      AIM.x - forward.x * back + right.x * side,
      AIM.y + Math.sin(pitch) * distance,
      AIM.z - forward.z * back + right.z * side,
    );

    // Keep the camera on the near side of walls between it and the player.
    const goalY = GOAL.y;
    let wallHit = -1;
    LOOK.copy(GOAL).sub(AIM);
    const reach = LOOK.length();
    if (reach > 1e-3) {
      LOOK.mulScalar(1 / reach);
      ray.origin.x = AIM.x;
      ray.origin.y = AIM.y;
      ray.origin.z = AIM.z;
      ray.dir.x = LOOK.x;
      ray.dir.y = LOOK.y;
      ray.dir.z = LOOK.z;
      // Walls, buildings, and rocks pull the camera in; trunks, posts, and people do not.
      const hit = world.castRay(ray, reach, true, undefined, CAMERA_RAY_GROUPS, undefined, rigid);
      if (hit !== null) {
        wallHit = hit.timeOfImpact;
        GOAL.copy(AIM).addScaled(LOOK, Math.max(0.5, hit.timeOfImpact - CAMERA_CLEARANCE));
      }
    }
    // Never under the ground there: the ground the walk meets (a location's own, a channel's
    // bed and banks, a deck), from just over the camera down, else the layout's terrain.
    const under =
      groundUnder(
        rapier,
        world,
        GOAL.x,
        GOAL.z,
        GOAL.y + CAMERA_GROUND_RISE,
        CAMERA_GROUND_REACH,
        filter.keep,
      ) ??
      channelGround(loadedNow(), GOAL.x, GOAL.z) ??
      terrainHeight(GOAL.x, GOAL.z);
    GOAL.y = Math.max(GOAL.y, under + CAMERA_GROUND_CLEARANCE);
    // Never under the water the player is in.
    if (inWater) GOAL.y = Math.max(GOAL.y, playerWater.level + SWIM_CAMERA_ABOVE);

    if (handed) {
      // From the chase camera's last view; it glides to its own place from there.
      VIEW.copy(HANDED);
      state.cameraPlaced = true;
    } else if (reducedMotion || !state.cameraPlaced) {
      VIEW.copy(GOAL);
      state.cameraPlaced = true;
    } else {
      VIEW.copy(view.getPosition());
      VIEW.x = damp(VIEW.x, GOAL.x, CAMERA_DAMPING, delta);
      VIEW.y = damp(VIEW.y, GOAL.y, CAMERA_DAMPING, delta);
      VIEW.z = damp(VIEW.z, GOAL.z, CAMERA_DAMPING, delta);
    }
    // The eased camera keeps over the ground too: easing over a crest runs under it.
    const viewGround =
      groundUnder(
        rapier,
        world,
        VIEW.x,
        VIEW.z,
        VIEW.y + CAMERA_GROUND_RISE,
        CAMERA_GROUND_REACH,
        filter.keep,
      ) ??
      channelGround(loadedNow(), VIEW.x, VIEW.z) ??
      terrainHeight(VIEW.x, VIEW.z);
    VIEW.y = cameraOverGround(VIEW.y, viewGround, CAMERA_GROUND_CLEARANCE);
    view.setPosition(VIEW);
    if (import.meta.env.DEV) {
      traceCamera({
        at: performance.now(),
        feetY: feet.y,
        drawnY: drawn.y,
        aimY: AIM.y,
        goalY,
        wallHit,
        underY: under,
        viewY: VIEW.y,
        x: drawn.x,
        z: drawn.z,
      });
    }
    if (lookAhead !== 0 || lookDown !== 0) {
      AIM.x += forward.x * lookAhead;
      AIM.z += forward.z * lookAhead;
      AIM.y -= lookDown;
    }
    // Out of the vehicle: first where the chase camera looked, then turning to the player.
    if (handed) HANDED_AIM.take(HANDED_LOOK, AIM);
    else if (reducedMotion) HANDED_AIM.clear();
    HANDED_AIM.lookAt(AIM, CAMERA_DAMPING, handed ? 0 : delta);
    view.lookAt(AIM);
  });

  return (
    <>
      <RigidBody ref={body} type="kinematicPosition">
        <CapsuleCollider
          ref={collider}
          args={[CAPSULE_HALF_HEIGHT, CAPSULE_RADIUS]}
          position={[0, CAPSULE_CENTER, 0]}
        />
        <Group ref={figure} name="player" visible={onFoot}>
          <PlayerModel fallback={<PlayerFigure />} />
        </Group>
      </RigidBody>
      {ownsCamera ? (
        <PerspectiveCamera ref={camera} makeDefault fov={55} near={0.2} far={1_200} />
      ) : null}
      <SwimEffects />
    </>
  );
}
