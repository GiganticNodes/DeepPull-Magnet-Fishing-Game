import { Vec3, type Entity } from 'playcanvas';
import { useEffect, useMemo, useRef } from 'react';

import type { LocationId } from '@deeppull/game-data';

import { useEngine, useFrame } from '../../engine/host/engine-context.ts';
import { PerspectiveCamera } from '../../engine/host/PerspectiveCamera.tsx';
import { clamp, damp } from '../../engine/math/scalar.ts';
import { CapsuleCollider } from '../../engine/physics/colliders.tsx';
import { useBeforePhysicsStep, usePhysics } from '../../engine/physics/physics-context.ts';
import type { RapierCollider, RapierRigidBody } from '../../engine/physics/rapier.ts';
import { RigidBody } from '../../engine/physics/RigidBody.tsx';
import { Group } from '../../engine/scene/Group.tsx';
import { mountedLocationOf, type MountedLocation } from '../../state/location-store.ts';
import { useWorldStore } from '../../state/world-store.ts';
import { readMove, type MoveAxes } from '../../systems/input/input.ts';
import { LEAVE_TALK_METERS, useConversationStore } from '../../systems/interaction/conversation.ts';
import {
  pickInteractable,
  registeredInteractables,
  useInteractionStore,
} from '../../systems/interaction/registry.ts';
import { registerFishingSpots } from '../../systems/interaction/spots.ts';
import { canWalkUp } from '../../systems/interaction/use-interaction.ts';
import {
  STEP_METERS,
  isDryFooting,
  nearestDryPoint,
  slideStep,
} from '../../systems/locations/location-data.ts';
import { useReducedMotion } from '../../systems/use-reduced-motion.ts';
import { forwardOf, headingOf, terrainHeight, type Place } from '../../systems/world-layout.ts';
import {
  CAPSULE_CENTER,
  CAPSULE_HALF_HEIGHT,
  CAPSULE_RADIUS,
  GRAVITY,
  TURN_SPEED,
  approachVelocity,
  confine,
  confineToArea,
  rightOf,
  spawnPose,
  turnToward,
  walkVelocity,
  wrapAngle,
} from './on-foot.ts';
import { PlayerFigure } from './PlayerFigure.tsx';
import { PlayerModel } from './PlayerModel.tsx';
import { playerState, takeSpawnRequest } from './player-state.ts';

/** The third person camera: meters behind the player, its pitch, and its height of aim. */
const CAMERA_DISTANCE = 5.2;
const CAMERA_PITCH = 0.34;
const CAMERA_PITCH_RANGE = [0.08, 0.95] as const;
const AIM_HEIGHT = 1.45;
/** Over the shoulder at a counter: closer, beside the player, aimed past the character. */
const COUNTER_DISTANCE = 3.4;
const COUNTER_SIDE = 1.1;
/** How fast the camera follows; higher is snappier. */
const CAMERA_DAMPING = 6;
/** How fast the camera swings behind a player walking forward, in radians per second. */
const FOLLOW_RATE = 1.6;
/** After a drag, the camera leaves the view alone this long, in milliseconds. */
const DRAG_HOLD_MS = 2_500;
/** Radians per pixel of a drag on the world. */
const DRAG_YAW = 0.006;
const DRAG_PITCH = 0.004;
/** The camera keeps this far in front of whatever the ray from the player hits. */
const CAMERA_CLEARANCE = 0.3;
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

// Scratch values of the frame loop and the physics step: one player exists, so one set of each.
const DESIRED = { x: 0, y: 0, z: 0 };
const NEXT = { x: 0, y: 0, z: 0 };
const TURN = { x: 0, y: 0, z: 0, w: 1 };
const AIM = new Vec3();
const GOAL = new Vec3();
const LOOK = new Vec3();
const VIEW = new Vec3();

/** The rotation about the up axis by `heading` radians (three's `setFromAxisAngle` on +Y). */
function turnTo(heading: number): typeof TURN {
  TURN.x = 0;
  TURN.y = Math.sin(heading / 2);
  TURN.z = 0;
  TURN.w = Math.cos(heading / 2);
  return TURN;
}

/** What the rig remembers between steps and frames, on a ref: never React state. */
interface Motion {
  heading: number;
  yaw: number;
  pitch: number;
  fallSpeed: number;
  /** The ground velocity now, which speeds up and slows down toward the input's. */
  velocity: Place;
  draggedAt: number;
  cameraPlaced: boolean;
  /** True until the player is placed at the spawn of the area it just stood up in. */
  spawnPending: boolean;
  /** While the fishing panel is open the angler stands at the stance; where it stood before. */
  holding: { readonly from: { x: number; y: number; z: number } } | undefined;
}

/**
 * Puts the player on its feet at the spot the driving system asked for, or at the area's spawn.
 */
function standUp(rigid: RapierRigidBody, area: LocationId, state: Motion): void {
  const pose = takeSpawnRequest() ?? spawnPose(area);
  const feet = { x: pose.x, y: terrainHeight(pose.x, pose.z), z: pose.z };
  rigid.setEnabled(true);
  rigid.setTranslation(feet, true);
  rigid.setNextKinematicTranslation(feet);
  rigid.setRotation(turnTo(pose.heading), true);
  state.heading = pose.heading;
  state.yaw = pose.heading;
  state.fallSpeed = 0;
  state.velocity = { x: 0, z: 0 };
  state.cameraPlaced = false;
  state.spawnPending = false;
  state.holding = undefined;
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
  const ownsCamera = onFoot && focus !== 'fishing';

  const { world, rapier } = usePhysics();
  const { canvas } = useEngine();
  const reducedMotion = useReducedMotion();
  const body = useRef<RapierRigidBody>(null);
  const collider = useRef<RapierCollider>(null);
  const camera = useRef<Entity>(null);
  const motion = useRef<Motion>({
    heading: 0,
    yaw: 0,
    pitch: CAMERA_PITCH,
    fallSpeed: 0,
    velocity: { x: 0, z: 0 },
    draggedAt: -Infinity,
    cameraPlaced: false,
    spawnPending: true,
    holding: undefined,
  });
  const ray = useMemo(() => new rapier.Ray({ x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 1 }), [rapier]);
  const footing = useMemo(
    () => new rapier.Ray({ x: 0, y: 0, z: 0 }, { x: 0, y: -1, z: 0 }),
    [rapier],
  );
  /**
   * The colliders the walk meets. At a lake whose location is in the scene, the region's
   * heightfields give way to the location's own ground and structures.
   */
  const filter = useMemo(() => {
    const state = { location: undefined as MountedLocation | undefined };
    const keep = (candidate: RapierCollider): boolean =>
      state.location === undefined || candidate.shapeType() !== rapier.ShapeType.HeightField;
    return { state, keep };
  }, [rapier]);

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
    const created = world.createCharacterController(0.02);
    created.enableAutostep(0.35, 0.2, false);
    created.enableSnapToGround(0.4);
    created.setMaxSlopeClimbAngle((50 * Math.PI) / 180);
    created.setSlideEnabled(true);
    controller.current = created;
    return () => {
      controller.current = undefined;
      world.removeCharacterController(created);
    };
  }, [world]);

  useEffect(() => registerFishingSpots(), []);

  // While the player drives, the walking body leaves the physics world, so the vehicle and the
  // camera rays never meet an invisible capsule.
  useEffect(() => {
    body.current?.setEnabled(onFoot);
  }, [onFoot]);

  // Standing up in an area, or leaving the ground to the vehicle. The body may not exist yet on
  // the first render, so the frame loop places the player once it does.
  useEffect(() => {
    playerState.onFoot = onFoot;
    useConversationStore.getState().endTalk();
    motion.current.spawnPending = onFoot;
    if (!onFoot) {
      useInteractionStore.getState().setFocused(undefined);
      playerState.speed = 0;
      body.current?.setEnabled(false);
    }
  }, [onFoot, area]);

  // Dragging on the world turns the view around the player.
  useEffect(() => {
    if (!ownsCamera) return;
    let last: { x: number; y: number; id: number } | undefined;
    const down = (event: PointerEvent): void => {
      if (event.button !== 0) return;
      last = { x: event.clientX, y: event.clientY, id: event.pointerId };
      canvas.setPointerCapture(event.pointerId);
    };
    const move = (event: PointerEvent): void => {
      if (last?.id !== event.pointerId) return;
      const state = motion.current;
      state.yaw = wrapAngle(state.yaw - (event.clientX - last.x) * DRAG_YAW);
      state.pitch = clamp(
        state.pitch + (event.clientY - last.y) * DRAG_PITCH,
        CAMERA_PITCH_RANGE[0],
        CAMERA_PITCH_RANGE[1],
      );
      state.draggedAt = performance.now();
      last = { x: event.clientX, y: event.clientY, id: event.pointerId };
    };
    const up = (event: PointerEvent): void => {
      if (last?.id !== event.pointerId) return;
      last = undefined;
      if (canvas.hasPointerCapture(event.pointerId)) canvas.releasePointerCapture(event.pointerId);
    };
    canvas.addEventListener('pointerdown', down);
    canvas.addEventListener('pointermove', move);
    canvas.addEventListener('pointerup', up);
    canvas.addEventListener('pointercancel', up);
    return () => {
      canvas.removeEventListener('pointerdown', down);
      canvas.removeEventListener('pointermove', move);
      canvas.removeEventListener('pointerup', up);
      canvas.removeEventListener('pointercancel', up);
    };
  }, [canvas, ownsCamera]);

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
    if (state.spawnPending) {
      standUp(rigid, nowArea, state);
      return;
    }
    const location = mountedLocationOf(nowArea);
    const from = rigid.translation();

    // Fishing: the angler stands at the stance of the location, on its deck or ground, facing
    // the grid; afterwards a player who was lifted onto a high deck steps back down.
    const stance = location?.stance;
    if (useWorldStore.getState().focus === 'fishing' && location !== undefined && stance) {
      state.holding ??= { from: { x: from.x, y: from.y, z: from.z } };
      NEXT.x = stance.x;
      NEXT.z = stance.z;
      NEXT.y = surfaceUnder(location, stance.x, stance.y + FOOTING_RISE, stance.z) ?? stance.y;
      rigid.setNextKinematicTranslation(NEXT);
      state.heading = stance.heading;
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

    const wanted = walkVelocity(canWalkUp() ? readMove() : STILL, state.yaw);
    const velocity = approachVelocity(state.velocity, wanted, dt);
    state.velocity = velocity;
    state.fallSpeed = Math.min(state.fallSpeed + GRAVITY * dt, TERMINAL_SPEED);
    DESIRED.x = velocity.x * dt;
    DESIRED.y = -state.fallSpeed * dt;
    DESIRED.z = velocity.z * dt;
    filter.state.location = location;
    kcc.computeColliderMovement(capsule, DESIRED, undefined, undefined, filter.keep);
    const moved = kcc.computedMovement();
    if (kcc.computedGrounded()) state.fallSpeed = 0;

    const target = { x: from.x + moved.x, z: from.z + moved.z };
    let confined: Place;
    let floor: number;
    if (location === undefined) {
      confined = confine(nowArea, target);
      floor = terrainHeight(confined.x, confined.z);
    } else {
      // On the location's own ground: never onto the water, but onto a jetty or a dock.
      const top = from.y + FOOTING_RISE;
      const level = location.data.water.level;
      if (!isDryFooting(surfaceUnder(location, from.x, top, from.z), level)) {
        // The location's ground appeared under a player who stood on the region's placeholder
        // shore, which is its water here, and every step would be wet: out to dry land.
        const out = nearestDryPoint(
          from,
          (x, z) =>
            isDryFooting(surfaceUnder(location, x, level + RESCUE_RISE, z, RESCUE_REACH), level),
          location.approach ?? from,
        );
        NEXT.x = out.x;
        NEXT.z = out.z;
        NEXT.y = surfaceUnder(location, out.x, level + RESCUE_RISE, out.z, RESCUE_REACH) ?? from.y;
        rigid.setNextKinematicTranslation(NEXT);
        state.fallSpeed = 0;
        state.velocity = { x: 0, z: 0 };
        playerState.speed = 0;
        return;
      }
      confined = slideStep({ x: from.x, z: from.z }, confineToArea(nowArea, target), (x, z) =>
        isDryFooting(surfaceUnder(location, x, top, z), level),
      );
      floor = level - LOCATION_FLOOR_DEPTH;
    }
    NEXT.x = confined.x;
    NEXT.z = confined.z;
    NEXT.y = Math.max(from.y + moved.y, floor);
    if (NEXT.y === floor) state.fallSpeed = 0;
    rigid.setNextKinematicTranslation(NEXT);

    // Face the way of walking; standing at a character, face the character.
    const speed = Math.hypot(NEXT.x - from.x, NEXT.z - from.z) / dt;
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
    // Placed here too, so a paused physics world still shows the player where it stands up.
    if (state.spawnPending && nowArea !== 'road') standUp(rigid, nowArea, state);
    const feet = rigid.translation();
    playerState.x = feet.x;
    playerState.y = feet.y;
    playerState.z = feet.z;
    playerState.heading = state.heading;

    // What the player faces now, for the prompt; and leaving a character ends the talk.
    const interaction = useInteractionStore.getState();
    interaction.setFocused(
      canWalkUp() ? pickInteractable(registeredInteractables(), playerState) : undefined,
    );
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
    const { focus: nowFocus } = useWorldStore.getState();
    const counter = nowFocus === 'counter' && partner !== undefined;
    AIM.set(feet.x, feet.y + AIM_HEIGHT, feet.z);
    let distance = CAMERA_DISTANCE;
    let side = 0;
    if (counter) {
      // Over the shoulder, looking past the player at the character.
      const toward = headingOf(partner.position.x - feet.x, partner.position.z - feet.z);
      state.yaw = wrapAngle(state.yaw + wrapAngle(toward - state.yaw) * Math.min(1, delta * 3));
      distance = COUNTER_DISTANCE;
      side = COUNTER_SIDE;
      AIM.x = (feet.x + partner.position.x) / 2;
      AIM.z = (feet.z + partner.position.z) / 2;
    } else if (performance.now() - state.draggedAt > DRAG_HOLD_MS && playerState.speed > 0.5) {
      // Swing behind a player who walks, unless the player walks toward the camera.
      const gap = wrapAngle(state.heading - state.yaw);
      if (Math.abs(gap) < Math.PI * 0.6) {
        state.yaw = wrapAngle(state.yaw + clamp(gap, -1, 1) * FOLLOW_RATE * delta);
      }
    }
    const forward = forwardOf(state.yaw);
    const right = rightOf(state.yaw);
    const back = Math.cos(state.pitch) * distance;
    GOAL.set(
      AIM.x - forward.x * back + right.x * side,
      AIM.y + Math.sin(state.pitch) * distance,
      AIM.z - forward.z * back + right.z * side,
    );

    // Keep the camera on the near side of walls between it and the player.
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
      const hit = world.castRay(ray, reach, true, undefined, undefined, undefined, rigid);
      if (hit !== null) {
        GOAL.copy(AIM).addScaled(LOOK, Math.max(0.5, hit.timeOfImpact - CAMERA_CLEARANCE));
      }
    }
    GOAL.y = Math.max(GOAL.y, terrainHeight(GOAL.x, GOAL.z) + 0.4);

    if (reducedMotion || !state.cameraPlaced) {
      VIEW.copy(GOAL);
      state.cameraPlaced = true;
    } else {
      VIEW.copy(view.getPosition());
      VIEW.x = damp(VIEW.x, GOAL.x, CAMERA_DAMPING, delta);
      VIEW.y = damp(VIEW.y, GOAL.y, CAMERA_DAMPING, delta);
      VIEW.z = damp(VIEW.z, GOAL.z, CAMERA_DAMPING, delta);
    }
    view.setPosition(VIEW);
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
        <Group name="player" visible={onFoot}>
          <PlayerModel fallback={<PlayerFigure />} />
        </Group>
      </RigidBody>
      {ownsCamera ? (
        <PerspectiveCamera ref={camera} makeDefault fov={55} near={0.2} far={1_200} />
      ) : null}
    </>
  );
}
